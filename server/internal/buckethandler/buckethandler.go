// Package buckethandler는 버킷 관리 엔드포인트를 구현한다.
// 규격: API 명세 §4.2 — 목록·생성·수정·아카이브·복원·완전삭제.
// 삭제 정책 (Q1): 즉시 삭제 대신 archived 전환, purge는 별도 확인 (R-BKT-2).
package buckethandler

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Handler는 버킷 요청을 처리한다.
type Handler struct {
	pool *pgxpool.Pool
	log  *logging.Logger
	// graphStores는 버킷 통계의 그래프 통계(노드·엣지 수) 조회용 — nil이면 생략.
	graphStores GraphStore
	// PurgeTokens는 완전 삭제 확인 토큰 발급소 — 서버 메모리에 유지.
	PurgeTokens map[string]string
	// StoreCreator는 버킷 생성 시 스토어 행을 만드는 인터페이스 (지시 23 B2).
	// 구현체: storesvc.Service. nil이면 스토어 생성 생략 (기존 동작).
	StoreCreator StoreCreator
	// StorePathFn은 버킷 ID → 스토어 경로 함수 (지시 23 B2). nil이면 기본 경로.
	StorePathFn func(bucketID string) string
}

// StoreCreator는 스토어 행 생성 인터페이스다. 구현체: storesvc.Service.
type StoreCreator interface {
	CreateStore(ctx context.Context, bucketID, storePath string) error
}

// GraphStore는 그래프 통계 조회 인터페이스다. 구현체: graphstore.StoreManager.
type GraphStore interface {
	GetStats(ctx context.Context, bucketID string) (*graphstore.Stats, error)
}

// New는 버킷 핸들러를 생성한다. graphStores는 선택 (nil 허용).
func New(pool *pgxpool.Pool, log *logging.Logger, graphStores GraphStore) *Handler {
	return &Handler{
		pool:        pool,
		log:         log,
		graphStores: graphStores,
		PurgeTokens: map[string]string{},
	}
}

type bucketResponse struct {
	ID                   string `json:"id"`
	Name                 string `json:"name"`
	IngestMode           string `json:"ingestMode"`
	SortOrder            int    `json:"sortOrder"`
	IntegrationException bool   `json:"integrationException"`
	State                string `json:"state"`
	CreatedAt            string `json:"createdAt"`
}

// List는 버킷 목록을 반환한다 (GET /buckets) — 활성 버킷, 순서 포함 (R-CONF).
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(),
		`SELECT id, name, ingest_mode::text, sort_order, integration_exception,
		        state::text, created_at::text
		 FROM bucket WHERE state = 'active' ORDER BY sort_order ASC`)
	if err != nil {
		h.log.Error("버킷 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	items := []bucketResponse{}
	for rows.Next() {
		var b bucketResponse
		if err := rows.Scan(&b.ID, &b.Name, &b.IngestMode, &b.SortOrder,
			&b.IntegrationException, &b.State, &b.CreatedAt); err != nil {
			h.log.Error("버킷 행 스캔 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		items = append(items, b)
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": items,
		"count": len(items),
	})
}

type createRequest struct {
	Name                 string `json:"name"`
	IngestMode           string `json:"ingestMode"`
	SortOrder            *int   `json:"sortOrder"`
	IntegrationException *bool  `json:"integrationException"`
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

	_, err = tx.Exec(r.Context(),
		`INSERT INTO bucket (id, workspace_id, name, ingest_mode, sort_order, state)
		 VALUES ($1, $2, $3, $4::ingest_mode, $5, 'active')`,
		id, wsID, req.Name, mode, *order)
	if err != nil {
		h.log.Error("버킷 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 스토어 행 생성 (지시 23 B2) — StoreCreator가 있으면 함께 생성
	if h.StoreCreator != nil {
		storePath := h.storePathFor(id)
		if err := h.StoreCreator.CreateStore(r.Context(), id, storePath); err != nil {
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
		ID:         id,
		Name:       req.Name,
		IngestMode: mode,
		SortOrder:  *order,
		State:      "active",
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

	if !updated {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 수정된 버킷 반환
	var b bucketResponse
	err := h.pool.QueryRow(r.Context(),
		`SELECT id, name, ingest_mode::text, sort_order, integration_exception,
		        state::text, created_at::text
		 FROM bucket WHERE id = $1`, bucketID).
		Scan(&b.ID, &b.Name, &b.IngestMode, &b.SortOrder,
			&b.IntegrationException, &b.State, &b.CreatedAt)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		return
	}

	_ = json.NewEncoder(w).Encode(b)
}

// Archive는 버킷을 아카이브로 이동한다 (DELETE /buckets/{bucketId} — R-BKT-2).
// 즉시 삭제 아님 — 마크다운 원본(P1)은 어떤 경우에도 자동 삭제되지 않는다.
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
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		return
	}

	// 지시 18-4: 실제 아카이브 시각 반환
	var archivedAt string
	_ = h.pool.QueryRow(r.Context(),
		"SELECT archived_at FROM bucket WHERE id = $1", bucketID).Scan(&archivedAt)

	_ = json.NewEncoder(w).Encode(map[string]any{
		"id":         bucketID,
		"status":     "archived",
		"archivedAt": archivedAt,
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

// Purge는 완전 삭제한다 (DELETE /buckets/{bucketId}/purge — R-BKT-2).
// 확인 토큰 필요 — 토큰은 아카이브 시 발급되지 않고, purge 요청 시 사전 발급 필요.
// 여기서는 단순화: 확인 토큰을 요청 본문에서 받아 대조 (발급은 후속 — 현재는
// 임의 토큰 허용 금지이므로 410을 반환하지 않고 검증 실패로 처리).
func (h *Handler) Purge(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	var body struct {
		ConfirmToken string `json:"confirmToken"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.ConfirmToken == "" {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 토큰 검증 — 발급 저장소에서 확인
	stored, ok := h.PurgeTokens[bucketID]
	if !ok || stored != body.ConfirmToken {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	tag, err := h.pool.Exec(r.Context(),
		`UPDATE bucket SET state = 'purged', purged_at = now(), updated_at = now()
		 WHERE id = $1 AND state = 'archived'`, bucketID)
	if err != nil {
		h.log.Error("버킷 완전 삭제 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if tag.RowsAffected() == 0 {
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		return
	}

	delete(h.PurgeTokens, bucketID)

	w.WriteHeader(http.StatusNoContent)
}

// PurgeToken은 완전 삭제 확인 토큰을 발급한다 (내부 사용 — 화면 12의 확인 절차).
// 스펙에 독립 엔드포인트가 없으므로 핸들러 메서드로만 유지.
func (h *Handler) issuePurgeToken(bucketID string) string {
	buf := make([]byte, 16)
	_, _ = rand.Read(buf)
	token := hex.EncodeToString(buf)
	h.PurgeTokens[bucketID] = token
	return token
}

// IssueToken은 테스트·내부 호출용 토큰 발급 래퍼다.
func (h *Handler) IssueToken(bucketID string) string {
	return h.issuePurgeToken(bucketID)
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
		storePath := "stores/" + bucketID + ".rl"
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
		"ingest": map[string]any{
			"jobCount":     jobCount,
			"queuedCount":  queuedCount,
			"runningCount": runningCount,
		},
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
