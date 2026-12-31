// Package buckethandler는 버킷 관리 엔드포인트를 구현한다.
// 규격: API 명세 §4.2 — 목록·생성·수정·아카이브·복원·완전삭제.
// 삭제 정책 (Q1): 즉시 삭제 대신 archived 전환, purge는 별도 확인 (R-BKT-2).
package buckethandler

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/apitime"
	"github.com/yaioyaio/knowledge-studio/server/internal/conftoken"
	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/ntfevent"
	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Handler는 버킷 요청을 처리한다.
type Handler struct {
	pool *pgxpool.Pool
	log  *logging.Logger
	// graphStores는 버킷 통계의 그래프 통계(노드·엣지 수) 조회용 — nil이면 생략.
	graphStores GraphStore
	// PurgeTokens는 완전 삭제 확인 토큰 발급소 (지시 51 D-40 — conftoken 재사용).
	// 지시 32의 물리 통합 토큰과 같은 규칙: 32바이트·1회용·만료·버킷 ID에 묶임.
	PurgeTokens *conftoken.Store
	// StoreDir은 그래프 스토어 파일 루트 (기본 "stores") — 완전 삭제 보관 이동용.
	StoreDir string
	// LinksDir은 링크 기록 파일 루트 (기본 "ws-local/links") — 같은 이유로 보관 이동.
	LinksDir string
	// PurgeNotifier는 완전 삭제 알림 발행기 (지시 51 D-40) — nil이면 발행 안 함.
	PurgeNotifier Notifier
	// RetentionDays는 알림 보관 기간 (일) — 설정에서 주입.
	RetentionDays int
	// StoreCreator는 버킷 생성 시 스토어 행을 만드는 인터페이스 (지시 23 B2).
	// 구현체: storesvc.Service. nil이면 스토어 생성 생략 (기존 동작).
	StoreCreator StoreCreator
	// StorePathFn은 버킷 ID → 스토어 경로 함수 (지시 23 B2). nil이면 기본 경로.
	StorePathFn func(bucketID string) string
	// moveFn은 파일 이동 훅 (테스트 전용 — 실패 주입). nil이면 os.Rename.
	moveFn func(src, dst string) error
}

// Notifier는 알림 발행 인터페이스다 (backuphandler·ingestrunner와 같은 시그니처).
// 구현체: ntfstore.Store의 Publish.
type Notifier interface {
	Publish(ctx context.Context, eventKey, level, title string, body, targetScreen *string, targetParams []byte, retentionDays int) error
}

// StoreCreator는 스토어 행 생성 인터페이스다. 구현체: storesvc.Service.
// 지시 53 결함 수정: 생성기는 버킷 생성 트랜잭션(tx)을 받는다.
// 예전 시그니처는 풀의 별도 커넥션으로 넣어서 아직 커밋되지 않은 버킷 행을
// 보지 못했고, 그 결과 bucket_store 참조키 제약(23503)으로 버킷 생성이
// 항상 500이 됐다. 트랜잭션을 넘겨야 같이 커밋·롤백된다.
type StoreCreator interface {
	CreateStoreTx(ctx context.Context, tx pgx.Tx, bucketID, storePath string) error
}

// GraphStore는 그래프 통계 조회 인터페이스다. 구현체: graphstore.StoreManager.
type GraphStore interface {
	GetStats(ctx context.Context, bucketID string) (*graphstore.Stats, error)
}

// 기본 디렉터리 — 테스트에서 임시 경로로 바꿔 쓰기 위한 상수다.
const (
	defaultStoreDir = "stores"
	defaultLinksDir = "ws-local/links"
)

// storeDir은 스토어 파일 루트를 돌려준다 — 비어 있으면 기본값.
// 지시 53: 통계·보관 이동을 같은 값으로 쓴다 (하드코딩 "stores/" 금지).
func (h *Handler) storeDir() string {
	if h.StoreDir == "" {
		return defaultStoreDir
	}
	return h.StoreDir
}

// linksDir은 링크 기록 파일 루트를 돌려준다 — 비어 있으면 기본값.
func (h *Handler) linksDir() string {
	if h.LinksDir == "" {
		return defaultLinksDir
	}
	return h.LinksDir
}

// New는 버킷 핸들러를 생성한다. graphStores는 선택 (nil 허용).
func New(pool *pgxpool.Pool, log *logging.Logger, graphStores GraphStore) *Handler {
	return &Handler{
		pool:        pool,
		log:         log,
		graphStores: graphStores,
		PurgeTokens: conftoken.New(),
	}
}

type bucketResponse struct {
	ID                   string `json:"id"`
	Name                 string `json:"name"`
	IngestMode           string `json:"ingestMode"`
	Kind                 string `json:"kind"` // 버킷 종류 code·knowledge·personal (R-BKT-5, 지시 470)
	SortOrder            int    `json:"sortOrder"`
	IntegrationException bool   `json:"integrationException"`
	State                string `json:"state"`
	CreatedAt            string `json:"createdAt"`
}

// List는 버킷 목록을 반환한다 (GET /buckets) — 활성 버킷, 순서 포함 (R-CONF).
// 버킷 목록의 정렬 열은 sort_order이고, 결정 키로 식별자를 덧붙인다.
// 정렬 순서는 예전과 같게 유지한다(sort_order ASC).
var bucketListKeys = []pagination.Key{
	{Column: "sort_order"},
	{Column: "id"},
}

func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	limit, err := pagination.ParseLimit(r)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}
	page, err := pagination.ParseCursorWithLimit(r.URL.Query().Get("cursor"), limit, bucketListKeys)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}

	where, whereArgs := page.Where()
	rows, err := h.pool.Query(r.Context(),
		`SELECT id, name, ingest_mode::text, kind::text, sort_order, integration_exception,
		        state::text, created_at
		 FROM bucket WHERE state = 'active'`+where+`
		 ORDER BY `+page.OrderSQL()+`
		 LIMIT $`+strconv.Itoa(len(whereArgs)+1),
		append(append([]any{}, whereArgs...), page.FetchLimit())...)
	if err != nil {
		h.log.Error("버킷 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	items := []bucketResponse{}
	for rows.Next() {
		var b bucketResponse
		var createdAt time.Time
		if err := rows.Scan(&b.ID, &b.Name, &b.IngestMode, &b.Kind, &b.SortOrder,
			&b.IntegrationException, &b.State, &createdAt); err != nil {
			h.log.Error("버킷 행 스캔 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		b.CreatedAt = apitime.Format(createdAt)
		items = append(items, b)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("버킷 행 반복 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	hasMore := page.HasMore(len(items))

	// 초과분은 버린다 — 정한 건수만 돌려준다.
	if len(items) > page.Limit() {
		items = items[:page.Limit()]
	}

	// 커서는 이 쪽의 마지막 행(자른 뒤의 마지막)으로 만든다.
	next := ""
	if hasMore && len(items) > 0 {
		last := items[len(items)-1]
		next = pagination.CursorOf(bucketListKeys,
			[]string{strconv.Itoa(last.SortOrder), last.ID},
			[]bool{false, false})
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items":      items,
		"count":      len(items),
		"nextCursor": pagination.NilIfEmpty(next),
		"hasMore":    hasMore,
	})
}

// writeBadRequest는 쪽 나누기 요청 오류를 400(problem)으로 보낸다.
func (h *Handler) writeBadRequest(w http.ResponseWriter, _ *http.Request, cause error) {
	p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
	switch {
	case errors.Is(cause, pagination.ErrBadLimit):
		p.Detail = "limit은 1 이상의 정수여야 합니다."
	case errors.Is(cause, pagination.ErrBadCursor):
		p.Detail = "cursor를 해석할 수 없습니다."
	default:
		p.Detail = "목록 요청을 해석할 수 없습니다."
	}
	problem.Write(w, p)
}

type createRequest struct {
	Name                 string `json:"name"`
	IngestMode           string `json:"ingestMode"`
	Kind                 string `json:"kind"` // 생략(빈 값)이면 생성은 knowledge, 수정은 그대로 둔다 (지시 470)
	SortOrder            *int   `json:"sortOrder"`
	IntegrationException *bool  `json:"integrationException"`
}

// validBucketKind는 버킷 종류 허용 값인지 본다 (지시 470 — 스키마 열거형 bucket_kind).
func validBucketKind(kind string) bool {
	return kind == "code" || kind == "knowledge" || kind == "personal"
}

// Create는 버킷을 생성한다 (POST /buckets — R-BKT-3).
// 버킷과 스토어를 같은 트랜잭션으로 함께 만든다 (지시 23 B2) — StoreCreator가
// 연결되어 있으면 스토어 생성 실패 시 버킷 행을 남기지 않고 롤백한다.
func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	var req createRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	mode := req.IngestMode
	if mode == "" {
		mode = "manual"
	}
	if mode != "manual" && mode != "semi_auto" && mode != "auto" {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 지시 470: 버킷 종류 (R-BKT-5) — 생략하면 knowledge, 허용 값이 아니면 400.
	kind := req.Kind
	if kind == "" {
		kind = "knowledge"
	}
	if !validBucketKind(kind) {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 워크스페이스는 단일 (시드)
	var wsID string
	if err := h.pool.QueryRow(r.Context(),
		"SELECT id FROM workspace LIMIT 1").Scan(&wsID); err != nil {
		h.log.Error("워크스페이스 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 버킷 ID — 스키마 제약 확인 필요. 생성은 DB 기본 또는 애플리케이션발.
	id, err := newBucketID(r.Context(), h.pool)
	if err != nil {
		h.log.Error("버킷 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	order := req.SortOrder
	if order == nil {
		// 기존 활성 버킷 수 다음 순서
		var count int
		_ = h.pool.QueryRow(r.Context(),
			"SELECT count(*) FROM bucket WHERE state = 'active'").Scan(&count)
		tmp := count + 1
		order = &tmp
	}

	// 지시 23 B2: 버킷과 스토어를 같은 트랜잭션으로 생성 —
	// 스토어 생성 실패 시 버킷 행을 남기지 않는다.
	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		h.log.Error("버킷 생성 트랜잭션 시작 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer func() { _ = tx.Rollback(r.Context()) }()

	// 지시 94 (바): 생성 시각을 INSERT 가 돌려준다 — 응답이 그 값을 쓴다.
	// 예전에는 응답에 시각을 넣지 않아 빈 문자열로 나갔고, 오픈API는 이 필드를
	// 필수·비널 불가로 적고 있다. 열거형은 ::text로 뽑는다(시각 아님).
	var createdAt time.Time
	var integrationException bool
	err = tx.QueryRow(r.Context(),
		`INSERT INTO bucket (id, workspace_id, name, ingest_mode, sort_order, state, kind)
		 VALUES ($1, $2, $3, $4::ingest_mode, $5, 'active', $6::bucket_kind)
		 RETURNING created_at, integration_exception`,
		id, wsID, req.Name, mode, *order, kind).Scan(&createdAt, &integrationException)
	if err != nil {
		h.log.Error("버킷 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 스토어 행 생성 (지시 23 B2) — StoreCreator가 있으면 같은 트랜잭션으로 함께 생성
	if h.StoreCreator != nil {
		storePath := h.storePathFor(id)
		if err := h.StoreCreator.CreateStoreTx(r.Context(), tx, id, storePath); err != nil {
			// 스토어 생성 실패 → 버킷 생성도 실패 (트랜잭션 롤백)
			h.log.Error("스토어 생성 실패 (버킷 생성 함께 실패)", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
	}

	if err := tx.Commit(r.Context()); err != nil {
		h.log.Error("버킷 생성 커밋 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(bucketResponse{
		ID:                   id,
		Name:                 req.Name,
		IngestMode:           mode,
		Kind:                 kind,
		SortOrder:            *order,
		IntegrationException: integrationException,
		State:                "active",
		CreatedAt:            apitime.Format(createdAt),
	})
}

// storePathFor는 버킷 ID에 대응하는 스토어 경로를 반환한다 (지시 23 B2).
func (h *Handler) storePathFor(bucketID string) string {
	if h.StorePathFn != nil {
		return h.StorePathFn(bucketID)
	}
	return "stores/" + bucketID + ".rl"
}

// Update는 버킷을 수정한다 (PATCH /buckets/{bucketId} — R-BKT-1).
func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	var req createRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 지시 470: 버킷 종류 — 허용 값이 아니면 다른 열을 고치기 전에 400 으로 끝낸다.
	if req.Kind != "" && !validBucketKind(req.Kind) {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 수정 가능한 열만 — 상태 전이는 다른 엔드포인트
	updated := false
	if name := strings.TrimSpace(req.Name); name != "" {
		if _, err := h.pool.Exec(r.Context(),
			"UPDATE bucket SET name = $1, updated_at = now() WHERE id = $2 AND state = 'active'",
			name, bucketID); err != nil {
			h.log.Error("버킷 이름 수정 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		updated = true
	}
	if req.SortOrder != nil {
		if _, err := h.pool.Exec(r.Context(),
			"UPDATE bucket SET sort_order = $1, updated_at = now() WHERE id = $2 AND state = 'active'",
			*req.SortOrder, bucketID); err != nil {
			h.log.Error("버킷 순서 수정 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		updated = true
	}
	// 지시 21: integrationException 수정 — 키가 있으면 저장, 없으면 기존 값 유지
	if req.IntegrationException != nil {
		if _, err := h.pool.Exec(r.Context(),
			"UPDATE bucket SET integration_exception = $1, updated_at = now() WHERE id = $2 AND state = 'active'",
			*req.IntegrationException, bucketID); err != nil {
			h.log.Error("버킷 통합 예외 수정 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		updated = true
	}

	// 지시 470: 버킷 종류 수정 (R-BKT-5) — 키가 있으면 저장, 없으면 기존 값 유지
	if req.Kind != "" {
		if _, err := h.pool.Exec(r.Context(),
			"UPDATE bucket SET kind = $1::bucket_kind, updated_at = now() WHERE id = $2 AND state = 'active'",
			req.Kind, bucketID); err != nil {
			h.log.Error("버킷 종류 수정 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		updated = true
	}

	if !updated {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 수정된 버킷 반환
	var b bucketResponse
	var createdAt time.Time
	err := h.pool.QueryRow(r.Context(),
		`SELECT id, name, ingest_mode::text, kind::text, sort_order, integration_exception,
		        state::text, created_at
		 FROM bucket WHERE id = $1`, bucketID).
		Scan(&b.ID, &b.Name, &b.IngestMode, &b.Kind, &b.SortOrder,
			&b.IntegrationException, &b.State, &createdAt)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		return
	}
	b.CreatedAt = apitime.Format(createdAt)

	_ = json.NewEncoder(w).Encode(b)
}

// Archive는 버킷을 아카이브로 이동한다 (DELETE /buckets/{bucketId} — R-BKT-2).
// 즉시 삭제 아님 — 마크다운 원본(P1)은 어떤 경우에도 자동 삭제되지 않는다.
// 지시 90 D-76: 멱등 예외 (명세 §2.5) — 본문을 돌려주는 삭제라 글자 그대로의
// '204'를 쓸 수 없다. 이미 아카이브된 버킷에는 200과 현재 상태 본문을 낸다.
// 아예 없는 버킷 id는 돌려줄 본문이 없으므로 404를 유지한다.
func (h *Handler) Archive(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	tag, err := h.pool.Exec(r.Context(),
		`UPDATE bucket SET state = 'archived', archived_at = now(), updated_at = now()
		 WHERE id = $1 AND state = 'active'`, bucketID)
	if err != nil {
		h.log.Error("버킷 아카이브 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if tag.RowsAffected() == 0 {
		// 지시 90 D-76: 없거나 이미 아카이브됨 — 없으면 404, 이미 아카이브면 200 + 현재 상태.
		var state string
		var archivedAt *time.Time
		err := h.pool.QueryRow(r.Context(),
			"SELECT state::text, archived_at FROM bucket WHERE id = $1", bucketID).
			Scan(&state, &archivedAt)
		if err != nil {
			// 버킷 자체가 없음 — 404 유지.
			problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
			return
		}
		// 이미 아카이브됨 — 200 + 같은 모양의 본문 (멱등).
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"id":         bucketID,
			"status":     state,
			"archivedAt": apitime.FormatPtr(archivedAt),
		})
		return
	}

	// 지시 18-4: 실제 아카이브 시각 반환
	// 지시 91 D-77: archived_at 은 TIMESTAMPTZ 라 string 으로 스캔하면 실패하고
	// (오류가 무시돼 archivedAt 이 빈 문자열로 나갔다) 멱등 경로(*time.Time)와
	// 값이 달랐다. 같은 타입으로 읽어 두 경로가 같은 모양의 시각을 내게 했다.
	// 지시 93 D-79: 그 스캔 오류를 '_ =' 로 버리지 않고 처리한다 — 읽지 못한
	// 시각을 '없음'으로 바꾸면 값이 없는 것과 실패한 것을 구별할 수 없게 된다.
	var archivedAt *time.Time
	if err := h.pool.QueryRow(r.Context(),
		"SELECT archived_at FROM bucket WHERE id = $1", bucketID).Scan(&archivedAt); err != nil {
		h.log.Error("버킷 아카이브 시각 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"id":         bucketID,
		"status":     "archived",
		"archivedAt": apitime.FormatPtr(archivedAt),
	})
}

// Restore는 아카이브에서 복원한다 (POST /buckets/{bucketId}/restore — R-BKT-4).
func (h *Handler) Restore(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	tag, err := h.pool.Exec(r.Context(),
		`UPDATE bucket SET state = 'active', archived_at = NULL, updated_at = now()
		 WHERE id = $1 AND state = 'archived'`, bucketID)
	if err != nil {
		h.log.Error("버킷 복원 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if tag.RowsAffected() == 0 {
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		return
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"id":     bucketID,
		"status": "active",
	})
}

// purgePreview는 완전 삭제 미리보기다 (지시 51 D-40 — 1차 응답에 싣는다).
// 노트 보존(true)을 항상 알린다 — 마크다운 원본은 R-BKT-2대로 어떤 경우에도 보존된다.
type purgePreview struct {
	BucketName     string `json:"bucketName"`
	NodeCount      int    `json:"nodeCount"`
	LinkCount      int    `json:"linkCount"`
	NotesPreserved bool   `json:"notesPreserved"`
	Warning        string `json:"warning"`
}

// purgeWarning은 완전 삭제 경고 문구다 (API 명세 §4.2 — 원본 보존 경고).
const purgeWarning = "마크다운 원본은 보존됩니다. 그래프 스토어는 되돌릴 수 없습니다."

// Purge는 완전 삭제한다 (DELETE /buckets/{bucketId}/purge — R-BKT-2).
//
// 지시 51 D-40 — 한계 L8 해소. 2단계 확인 (지시 32의 conftoken 방식 재사용, 새 엔드포인트 없음):
//
//	1차(토큰 없음): 아무것도 바꾸지 않고 422 문제 응답 — 확장 필드에 일회용
//	  confirmToken(유효 5분, 버킷 ID에 묶임)과 미리보기(버킷 이름·노드·링크 수,
//	  노트 보존, 되돌릴 수 없음 경고)를 싣는다.
//	2차(같은 토큰 + bucketName): 실행 — DB state='purged', 스토어·링크 파일을
//	  보관 폴더로 이동. 파일은 지우지 않는다(os.Remove 계열 호출 없음).
//
// 이름 불일치·토큰 불일치·만료는 422이고 아무것도 바꾸지 않는다.
// 활성 버킷·마이그레이션 진행 중은 409이다.
//
// 지시 91 D-77 — 멱등 (명세 §2.5): 대상이 없거나 이미 완전 삭제됐으면(state='purged')
// 확인 토큰을 묻지 않고 204를 낸다. 지울 것이 없으므로 확인할 것도 없다.
// 이 경로는 아무것도 바꾸지 않는다 — 파일 이동·알림 발행·상태 변경이 없다
// (알림이 두 번 나가면 안 되므로). 그 아래 위 2단계 확인은 그대로다.
func (h *Handler) Purge(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	var body struct {
		ConfirmToken string `json:"confirmToken"`
		BucketName   string `json:"bucketName"`
	}
	// 본문이 없거나 잘못됐어도 1차(토큰 없음)로 본다 — 미리보기만 돌려준다.
	_ = json.NewDecoder(r.Body).Decode(&body)

	// 버킷 존재·상태 확인 — 미리보기에도 같은 검증을 쓴다.
	var name, state string
	err := h.pool.QueryRow(r.Context(),
		"SELECT name, state::text FROM bucket WHERE id = $1", bucketID).
		Scan(&name, &state)
	if err != nil {
		// 지시 91 D-77: 행 없음 — 지울 것이 없으므로 204 (명세 §2.5 멱등).
		// 읽기만 했으므로 부작용이 없다.
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if state == "purged" {
		// 지시 91 D-77: 이미 완전 삭제됨 — 확인 안 묻고 204.
		// 토큰이 있든 없든, 파일·알림·상태를 다시 건드리지 않는다.
		w.WriteHeader(http.StatusNoContent)
		return
	}

	if body.ConfirmToken == "" {
		// 대상 조건 — 아카이브된 버킷만 완전 삭제할 수 있다 (R-BKT-2).
		// 1차에서도 알린다: 미리보기만 받고 실행에서 막히는 것보다 낫다.
		if state != "archived" {
			h.writeNotArchived(w, state)
			return
		}
		if h.purgeBlocked(r) {
			h.writeMigrationBusy(w)
			return
		}

		preview := h.buildPurgePreview(r, bucketID, name)
		// 토큰은 버킷 ID에 묶인다 — 소스 없음, 대상만 (지시 32 조합 규칙 재사용).
		tok := h.PurgeTokens.Issue(nil, bucketID, preview)
		p := problem.New(problem.CodeUnprocessable, http.StatusUnprocessableEntity)
		p.Detail = "완전 삭제는 확인 절차가 필요합니다. 미리보드를 확인한 뒤 버킷 이름을 입력해 confirmToken과 함께 다시 요청하세요."
		p.Extensions = map[string]any{
			"confirmToken": tok,
			"expiresAt":    apitime.Format(time.Now().Add(5 * time.Minute)),
			"preview":      preview,
		}
		problem.Write(w, p)
		return
	}

	// 2차 — 토큰 검증. 만료·재사용·다른 버킷 발급은 모두 422이고 아무것도 바꾸지 않는다.
	ok, reason := h.PurgeTokens.Consume(body.ConfirmToken, nil, bucketID)
	if !ok {
		p := problem.New(problem.CodeUnprocessable, http.StatusUnprocessableEntity)
		switch reason {
		case "expired":
			p.Detail = "확인 토큰이 만료되었습니다. 미리보드를 다시 확인하세요."
		case "mismatch":
			p.Detail = "확인 토큰이 다른 버킷에 발급되었습니다."
		default:
			p.Detail = "확인 토큰이 유효하지 않습니다. 다시 요청하세요."
		}
		problem.Write(w, p)
		return
	}

	// 이름 확인 — 사용자가 미리보기의 이름을 그대로 다시 입력해야 실행된다.
	if body.BucketName != name {
		p := problem.New(problem.CodeUnprocessable, http.StatusUnprocessableEntity)
		p.Detail = "버킷 이름이 일치하지 않습니다. 미리보기의 이름과 정확히 같은지 확인하세요."
		problem.Write(w, p)
		return
	}

	// 실행 단계 대상 조건 — 1차 이후 상태가 바뀌었을 수 있으므로 다시 확인한다.
	if state != "archived" {
		h.writeNotArchived(w, state)
		return
	}
	if h.purgeBlocked(r) {
		h.writeMigrationBusy(w)
		return
	}

	// 실행 순서: ① 파일 보관 이동 → ② DB 갱신.
	// 파일 이동이 실패하면 DB를 건드리지 않는다 (되돌릴 여지를 남긴다).
	// DB 갱신이 실패하면 파일을 원위치로 되돌린다.
	archivePath, err := h.moveStoreAside(r, bucketID)
	if err != nil {
		h.log.Error("버킷 스토어 보관 이동 실패", err)
		p := problem.New(problem.CodeInternalError, http.StatusInternalServerError)
		p.Detail = "스토어를 보관 폴더로 옮기지 못했습니다. 버킷은 그대로 남아 있습니다."
		problem.Write(w, p)
		return
	}

	// 지시 51 D-40: 아카이브 시각을 비운다.
	// DB 제약 bucket_archive_coherent 는 (state='archived') = (archived_at IS NOT NULL)을
	// 강제한다 — state를 'purged'로 바꾸면서 archived_at을 남기면 제약을 위반한다.
	// 아카이브 이력은 삭제 시각(purged_at)이 대신 대체한다.
	// 지시 431 (가): 완전 삭제 때 이 버킷의 bucket_store 행도 같은 트랜잭션에서 지운다 —
	// 행이 남으면 스토어 화면·상태 줄에 없는 버킷의 스토어가 세어진다 (조사 402 D4 (가)).
	// 스키마는 바꾸지 않는다 (마이그레이션 없음) — 기존 행 정리는 별도 (지휘 세션).
	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		h.log.Error("버킷 완전 삭제 트랜잭션 시작 실패", err)
		p := problem.New(problem.CodeInternalError, http.StatusInternalServerError)
		p.Detail = "버킷을 완전히 삭제하지 못했습니다."
		problem.Write(w, p)
		return
	}
	tag, err := tx.Exec(r.Context(),
		`UPDATE bucket SET state = 'purged', archived_at = NULL,
		        purged_at = now(), updated_at = now()
		 WHERE id = $1 AND state = 'archived'`, bucketID)
	if err == nil && tag.RowsAffected() > 0 {
		_, err = tx.Exec(r.Context(),
			`DELETE FROM bucket_store WHERE bucket_id = $1`, bucketID)
	}
	if err != nil || tag.RowsAffected() == 0 {
		_ = tx.Rollback(r.Context())
		// DB 실패 — 파일을 원위치로 되돌린다 (이동 전 상태로).
		if rbErr := h.restoreFromArchive(r, bucketID, archivePath); rbErr != nil {
			h.log.Error("버킷 스토어 원위치 되돌리기 실패", rbErr)
		}
		if err != nil {
			h.log.Error("버킷 완전 삭제 실패", err)
		}
		p := problem.New(problem.CodeInternalError, http.StatusInternalServerError)
		p.Detail = "버킷을 완전히 삭제하지 못했습니다."
		problem.Write(w, p)
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		h.log.Error("버킷 완전 삭제 커밋 실패", err)
		// 커밋 실패 — 파일을 원위치로 되돌린다 (되돌릴 여지를 남긴다).
		if rbErr := h.restoreFromArchive(r, bucketID, archivePath); rbErr != nil {
			h.log.Error("버킷 스토어 원위치 되돌리기 실패", rbErr)
		}
		p := problem.New(problem.CodeInternalError, http.StatusInternalServerError)
		p.Detail = "버킷을 완전히 삭제하지 못했습니다."
		problem.Write(w, p)
		return
	}

	// 알림 — 발행 실패는 로그만 (알림은 파생물).
	h.publishPurged(r.Context(), bucketID)

	w.WriteHeader(http.StatusNoContent)
}

// purgeBlocked는 이 버킷이 마이그레이션의 소스·대상으로 묶여 있으면 true다.
func (h *Handler) purgeBlocked(r *http.Request) bool {
	bucketID := chi.URLParam(r, "bucketId")
	var busy bool
	_ = h.pool.QueryRow(r.Context(),
		`SELECT EXISTS(
			SELECT 1 FROM migration
			WHERE state IN ('pending','running')
			  AND (source_bucket_ids && $1 OR target_bucket_id = ANY($1)))`,
		[]string{bucketID}).Scan(&busy)
	return busy
}

// writeNotArchived는 활성(또는 이미 삭제된) 버킷에 대한 409다.
func (h *Handler) writeNotArchived(w http.ResponseWriter, state string) {
	p := problem.New(problem.CodeBucketArchived, http.StatusConflict)
	if state == "active" {
		p.Detail = "활성 버킷은 완전히 삭제할 수 없습니다. 먼저 아카이브하세요."
	} else {
		p.Detail = "이미 완전히 삭제된 버킷입니다."
	}
	problem.Write(w, p)
}

// writeMigrationBusy는 마이그레이션 진행 중 409다.
func (h *Handler) writeMigrationBusy(w http.ResponseWriter) {
	p := problem.New(problem.CodeMigrationInProgress, http.StatusConflict)
	p.Detail = "이 버킷에 대한 마이그레이션이 진행 중입니다. 완료된 뒤 다시 시도하세요."
	problem.Write(w, p)
}

// buildPurgePreview는 미리보기를 만든다 — 버킷 이름·노드 수·링크 수, 노트 보존.
// 그래프 통계는 선택(graphStores nil이면 0)이고, 실패해도 미리보기를 막지 않는다.
func (h *Handler) buildPurgePreview(r *http.Request, bucketID, name string) purgePreview {
	pv := purgePreview{BucketName: name, NotesPreserved: true, Warning: purgeWarning}
	if h.graphStores != nil {
		if st, err := h.graphStores.GetStats(r.Context(), bucketID); err == nil && st != nil {
			pv.NodeCount = int(st.NodeCount)
			pv.LinkCount = int(st.RelCount)
		}
	}
	return pv
}

// moveStoreAside는 스토어 파일·링크 기록 파일을 보관 폴더로 옮긴다.
// 지시 51 D-40: 파일을 지우지 않고 옮기기만 한다(os.Remove 계열 호출 없음).
// 반환값은 보관 디렉터리 경로 — DB 실패 시 되돌리리에 쓴다.
// 스토어 파일이 없어도(없을 수 있다) 성공으로 본다. 링크 파일만 있어도 옮긴다.
func (h *Handler) moveStoreAside(r *http.Request, bucketID string) (string, error) {
	storeDir := h.storeDir()
	linksDir := h.linksDir()

	stamp := time.Now().UTC().Format("20060102T150405")
	archiveDir := filepath.Join(storeDir, "purged", bucketID+"-"+stamp)

	storeSrc := filepath.Join(storeDir, bucketID+".rl")
	linkSrc := filepath.Join(linksDir, bucketID+".md")

	_, storeErr := os.Stat(storeSrc)
	_, linkErr := os.Stat(linkSrc)
	if storeErr != nil && linkErr != nil {
		// 둘 다 없다 — 옮길 것이 없다 (성공).
		return "", nil
	}

	if err := os.MkdirAll(archiveDir, 0o755); err != nil {
		return "", fmt.Errorf("보관 폴더 생성 실패: %w", err)
	}

	moved := 0
	move := h.moveFn
	if move == nil {
		move = os.Rename
	}

	if storeErr == nil {
		if err := move(storeSrc, filepath.Join(archiveDir, bucketID+".rl")); err != nil {
			return archiveDir, fmt.Errorf("스토어 파일 이동 실패: %w", err)
		}
		moved++
	}
	if linkErr == nil {
		if err := move(linkSrc, filepath.Join(archiveDir, bucketID+".md")); err != nil {
			return archiveDir, fmt.Errorf("링크 기록 이동 실패: %w", err)
		}
		moved++
	}
	if moved == 0 {
		return "", nil
	}
	return archiveDir, nil
}

// restoreFromArchive는 DB 실패 뒤 파일을 원위치로 되돌린다.
func (h *Handler) restoreFromArchive(r *http.Request, bucketID, archiveDir string) error {
	if archiveDir == "" {
		return nil
	}
	storeDir := h.storeDir()
	linksDir := h.linksDir()
	move := h.moveFn
	if move == nil {
		move = os.Rename
	}

	storeDst := filepath.Join(storeDir, bucketID+".rl")
	linkDst := filepath.Join(linksDir, bucketID+".md")

	for _, pair := range [][2]string{
		{filepath.Join(archiveDir, bucketID+".rl"), storeDst},
		{filepath.Join(archiveDir, bucketID+".md"), linkDst},
	} {
		if _, err := os.Stat(pair[0]); err != nil {
			continue // 그 파일은 없었다
		}
		if err := os.MkdirAll(filepath.Dir(pair[1]), 0o755); err != nil {
			return err
		}
		if err := move(pair[0], pair[1]); err != nil {
			return err
		}
	}
	return nil
}

// publishPurged는 완전 삭제 알림을 발행한다 (지시 51 D-40).
// 발행 실패는 로그만 남기고 계속한다 — 알림은 파생물 (지시 26 D-8).
func (h *Handler) publishPurged(ctx context.Context, bucketID string) {
	if h.PurgeNotifier == nil {
		return
	}
	p := ntfevent.BucketPurged(bucketID)
	targetScreen := &p.TargetScreen
	if err := h.PurgeNotifier.Publish(ctx, p.EventKey, p.Level, p.Title,
		p.Body, targetScreen, p.TargetParams, h.RetentionDays); err != nil {
		h.log.Error("알림 발행 실패 (버킷 완전 삭제)", err)
	}
}

// Stats는 버킷 통계를 반환한다 (GET /buckets/{bucketId}/stats — 화면 02·03).
// 메타데이터(인제스트 잡·검수 큐)와 그래프 통계(노드·엣지 수)를 반환한다.
func (h *Handler) Stats(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	// 버킷 존재 확인
	var name, state string
	err := h.pool.QueryRow(r.Context(),
		"SELECT name, state::text FROM bucket WHERE id = $1", bucketID).
		Scan(&name, &state)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		return
	}

	// 인제스트 잡 통계
	var jobCount, queuedCount, runningCount int
	_ = h.pool.QueryRow(r.Context(),
		`SELECT count(*),
		        count(*) FILTER (WHERE state = 'queued'),
		        count(*) FILTER (WHERE state = 'running')
		 FROM ingest_job WHERE bucket_id = $1`, bucketID).
		Scan(&jobCount, &queuedCount, &runningCount)

	// 최근 인제스트 완료 시각 (지시 129 D-115) — 목업 화면 02·03 의 '최종 인제스트' 자리.
	// 이 버킷의 잡 행만 보는 조회 하나다. 아직 끝나지 않은 잡(대기·실행 중)은 finished_at 이
	// 비어 있어서 저절로 빠지고, 끝난 잡이 하나도 없으면 칸을 싣지 않는다.
	var lastFinished *time.Time
	if err := h.pool.QueryRow(r.Context(),
		`SELECT max(finished_at) FROM ingest_job WHERE bucket_id = $1`, bucketID).
		Scan(&lastFinished); err != nil {
		h.log.Warn("최근 인제스트 시각 조회 실패 (버킷 통계) — 이 칸은 싣지 않는다")
	}
	ingestStats := map[string]any{
		"jobCount":     jobCount,
		"queuedCount":  queuedCount,
		"runningCount": runningCount,
	}
	if lastFinished != nil {
		ingestStats["lastFinishedAt"] = apitime.Format(*lastFinished)
	}

	// 검수 큐 통계
	var reviewCount int
	_ = h.pool.QueryRow(r.Context(),
		`SELECT count(*) FROM review_item ri
		 JOIN bucket b ON b.id = ri.bucket_id
		 WHERE b.id = $1 AND ri.state = 'pending'`, bucketID).
		Scan(&reviewCount)

	// 그래프 통계 (노드·엣지 수) — 스토어 연동
	graphStats := map[string]any{}
	if h.graphStores != nil {
		// 스토어 파일 존재 여부로 가용성 판단 (Relate는 없는 경도 빈 결과 반환)
		// 지시 53 결함 수정: 경로를 하드코딩("stores/")하지 않고 주입한 StoreDir을 쓴다.
		// 예전 코드는 조립이 다른 스토어 루트를 주입해도 항상 기본 경로를 봤어서,
		// 그 루트를 쓰는 서버(또는 임시 루트를 쓰는 테스트)에서는
		// 파일이 있어도 available=false로 나왔고 노드·엣지 수가 안 나왔다.
		storePath := filepath.Join(h.storeDir(), bucketID+".rl")
		if _, statErr := os.Stat(storePath); statErr != nil {
			graphStats = map[string]any{"available": false}
		} else {
			st, err := h.graphStores.GetStats(r.Context(), bucketID)
			if err != nil {
				h.log.Error("그래프 통계 조회 실패", err)
				graphStats = map[string]any{"available": false}
			} else {
				graphStats = map[string]any{
					"available": true,
					"nodeCount": st.NodeCount,
					"relCount":  st.RelCount,
				}
			}
		}
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"bucketId": bucketID,
		"name":     name,
		"state":    state,
		"ingest":   ingestStats,
		"review": map[string]any{
			"pendingCount": reviewCount,
		},
		"graph": graphStats,
		"meta": map[string]any{
			"note": "그래프 통계는 스토어에서 실시간 조회 — 미기동 스토어는 available=false",
		},
	})
}

// newBucketID는 버킷 ID를 생성한다 — 스키마 제약: bkt- + 크록포드 26자.
// 크록포드는 서버 측 ULID 생성기가 없어 결정적 대체: 타임스탬프 기반 무작위.
// (형식 제약만 채우면 되고 ULID 정렬성은 버킷 순서와 무관 — sort_order 사용)
func newBucketID(ctx interface{ Done() <-chan struct{} }, pool *pgxpool.Pool) (string, error) {
	const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ" // 0,1,I,L 제외 32자
	buf := make([]byte, 26)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 26)
	for i, b := range buf {
		out[i] = crockford[int(b)%32]
	}
	return "bkt-" + string(out), nil
}
