// Package ingesthandler는 인제스트 엔드포인트를 구현한다.
// 규격: API 명세 §4.5 — 버킷별 잡 상태 목록, 잡 조회, 잡 취소.
// 잡 실행은 Python 워커가 담당 (확정 T-6) — 여기서는 상태 조회/취소만.
// 문서 업로드는 멀티파트로 받고 (v0.10), 파일은 서버가 정한 업로드 루트 아래에만 저장한다.
package ingesthandler

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/apitime"
	"github.com/yaioyaio/knowledge-studio/server/internal/excludepattern"
	"github.com/yaioyaio/knowledge-studio/server/internal/idempotency"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/ntfevent"
	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// allowedExtensions는 허용 확장자 화이트리스트 — API 명세 §4.5.
var allowedExtensions = map[string]bool{
	".md":       true,
	".markdown": true,
	".txt":      true,
}

// 업로드 한도 상수 — API 명세 §4.5 (v0.10), 보안 가이드 §4.5.
// 핸들러 필드로 주입 가능 (지시 11-F 테스트) — 기본값은 여기서 정의한다.
const (
	// MaxUploadFileSize는 파일당 최대 크기 (10MB).
	MaxUploadFileSize = 10 << 20
	// MaxUploadRequestSize는 요청당 최대 크기 (파일 20개 × 10MB + 멀티파트 오버헤드 여유).
	MaxUploadRequestSize = 210 << 20
	// MaxUploadFileCount는 요청당 최대 파일 개수.
	MaxUploadFileCount = 20
)

// Handler는 인제스트 요청을 처리한다.
type Handler struct {
	pool       *pgxpool.Pool
	log        *logging.Logger
	uploadRoot string // 업로드 루트 절대 경로 — UPLOAD_ROOT 환경변수 또는 기본값 (워커와 동일, 지시 11-B)

	// 테스트용 한도 주입 (지시 11-F) — 기본값은 아래 상수.
	maxFileSize    int64 // 파일당 최대 크기 (기본 MaxUploadFileSize)
	maxRequestSize int64 // 요청 전체 최대 크기 (기본 MaxUploadRequestSize)
	maxFileCount   int   // 요청당 최대 파일 개수 (기본 MaxUploadFileCount)

	wikiTrigger WikiTrigger // 위키 자동 재생성 트리거 (지시 12-B) — nil이면 트리거 안 함
	tagTrigger  TagTrigger  // 태그 재계산 트리거 (지시 28 D-15) — nil이면 트리거 안 함
	runner      JobRunner   // 워커 실행기 (지시 22) — nil이면 실행 안 함
	graphWriter GraphWriter // 그래프 적재 (지시 23 B1) — nil이면 커밋 시 그래프 적재 생략
	storeLoader StoreLoader // 커밋 전 스토어 초기화 (지시 23 B2) — nil이면 생략
	notifier    Notifier    // 알림 발행 (지시 26 D-7) — nil이면 발행 안 함
	retention   int         // 알림 보관 기간 (일) — 설정에서 주입 (지시 26 D-9)
}

// TagTrigger는 태그 재계산 요청 인터페이스다. 구현체: tagtrigger.Trigger.
type TagTrigger interface {
	Request()
}

// WikiTrigger는 위키 자동 재생성 요청 인터페이스다. 구현체: wikitrigger.Trigger.
type WikiTrigger interface {
	Request(bucketID string)
}

// JobRunner는 워커 실행 인터페이스다. 구현체: ingestrunner.ExecRunner.
type JobRunner interface {
	Start(jobID string)
}

// GraphWriter는 커밋 시점 그래프 적재 인터페이스다 (지시 23 B1).
// 구현체: graphstore.StoreManager.
type GraphWriter interface {
	UpsertNodes(ctx context.Context, bucketID string, nodes []NodeInput) error
	// UpsertEdges는 미리보기 간선을 적재한다 (지시 42 D-34 — 간선 추출 지원).
	// 양 끝 gid가 스토어에 없으면 graphstore가 건너뛴다.
	UpsertEdges(ctx context.Context, bucketID string, edges []EdgeInput) error
}

// EdgeInput은 커밋 시점에 적재할 간선 입력이다 (지시 42 D-34).
// 양 끝은 미리보기에서 gid로 변환된 값으로 지시한다.
type EdgeInput struct {
	SrcGID        string  `json:"srcGid"`
	DstGID        string  `json:"dstGid"`
	EdgeType      string  `json:"edgeType"`
	ConfidenceTag string  `json:"confidenceTag"`
	Confidence    float64 `json:"confidence"`
	Source        string  `json:"source"`
	CreatedAt     string  `json:"createdAt"`
}

// NodeInput은 커밋 시점에 적재할 노드 입력이다 (지시 23 B1).
// graphstore.NodeInput과 동일 형태 — 인터페이스 분리 유지.
// 지시 45 D-38: 발췌(Excerpt) 추가 — 커밋 시 그래프에 저장되는 속성.
type NodeInput struct {
	GID           string  `json:"gid"`
	Label         string  `json:"label"`
	Kind          string  `json:"kind"`
	ConfidenceTag string  `json:"confidenceTag"`
	Confidence    float64 `json:"confidence"`
	Source        string  `json:"source"`
	CreatedAt     string  `json:"createdAt"`
	Excerpt       string  `json:"excerpt"`
}

// StoreLoader는 커밋 전 스토어 초기화 인터페이스다 (지시 23 B2).
// 구현체: ingesthandler의 storeLoaderAdapter가 storesvc를 감싼다.
type StoreLoader interface {
	EnsureStore(ctx context.Context, bucketID string) error
}

// Notifier는 알림 발행 인터페이스다 (지시 26 D-7).
// 구현체: ntfstore.Store의 Publish.
type Notifier interface {
	Publish(ctx context.Context, eventKey, level, title string, body, targetScreen *string, targetParams []byte, retentionDays int) error
}

// New는 인제스트 핸들러를 생성한다.
func New(pool *pgxpool.Pool, log *logging.Logger) *Handler {
	return &Handler{
		pool:           pool,
		log:            log,
		uploadRoot:     DefaultUploadRoot(),
		maxFileSize:    MaxUploadFileSize,
		maxRequestSize: MaxUploadRequestSize,
		maxFileCount:   MaxUploadFileCount,
	}
}

// SetRunner는 워커 실행기를 설정한다 (지시 22).
func (h *Handler) SetRunner(r JobRunner) {
	h.runner = r
}

// SetWikiTrigger는 위키 트리거를 주입한다 (지시 12-B).
func (h *Handler) SetWikiTrigger(t WikiTrigger) {
	h.wikiTrigger = t
}

// SetTagTrigger는 태그 재계산 트리거를 주입한다 (지시 28 D-15).
func (h *Handler) SetTagTrigger(t TagTrigger) {
	h.tagTrigger = t
}

// SetGraphWriter는 커밋 시점 그래프 적재기를 주입한다 (지시 23 B1).
func (h *Handler) SetGraphWriter(gw GraphWriter) {
	h.graphWriter = gw
}

// SetStoreLoader는 커밋 전 스토어 초기화기를 주입한다 (지시 23 B2).
func (h *Handler) SetStoreLoader(sl StoreLoader) {
	h.storeLoader = sl
}

// SetNotifier는 알림 발행기를 주입한다 (지시 26 D-7).
func (h *Handler) SetNotifier(n Notifier) {
	h.notifier = n
}

// SetRetentionDays는 알림 보관 기간을 주입한다 (지시 26 D-9).
func (h *Handler) SetRetentionDays(days int) {
	h.retention = days
}

// SetUploadRoot는 업로드 루트를 주입한다 (지시 53 T1).
// 빈 값은 무시한다 — 기본 루트(DefaultUploadRoot)를 유지한다.
// 조립(assembly.go)이 폴더 경로를 Config로 받아 여기 넘긴다:
// 테스트는 실제 작업 폴더 대신 임시 폴더를 써야 하므로 경로 자리가 필요했다.
// 값은 워커에도 같은 값으로 넘어가야 한다(실행기가 UPLOAD_ROOT를 넘긴다 — 지시 11-B).
func (h *Handler) SetUploadRoot(root string) {
	if root == "" {
		return
	}
	h.uploadRoot = root
}

// DefaultUploadRoot는 업로드 루트를 반환한다 — 지시 11-B.
// 우선순위: UPLOAD_ROOT 환경변수 → 저장소 구조 기준 기본값(서버 실행 폴더의 형제
// 폴더 '../../server/uploads'에서 계산 — 실행 폴더가 달라도 같은 폴더를 가리켜야 한다).
// 반환값은 항상 절대 경로다. 워커(Python)의 기본값과 같은 폴더를 가리킨다
// (테스트: TestUploadRootDefaultMatchesWorker).
func DefaultUploadRoot() string {
	if env := os.Getenv("UPLOAD_ROOT"); env != "" {
		abs, err := filepath.Abs(env)
		if err == nil {
			return abs
		}
		return env
	}
	// 저장소 구조 기준: 이 코드는 server/internal/ingesthandler에 있다.
	// 실행 폴더와 무관하게 소스 트리 위치에서 계산할 수 없으므로,
	// 빌드 시점이 아니라 실행 시점의 워커 기본값(../../server/uploads 기준)과
	// 같은 폴더를 가리키도록 저장소 루트 상대 경로를 쓴다.
	// 저장소 루트 = 이 파일이 있는 저장소의 루트 — 런타임에 알 수 없으므로
	// 서버 실행 폴더 기준 'uploads'를 절대 경로로 변환한다 (서버는 저장소 루트에서
	// 실행되는 것이 관례). 워커 기본값과 일치 여부는 테스트로 확인한다.
	abs, err := filepath.Abs(filepath.Join(".", "uploads"))
	if err != nil {
		return filepath.Join(".", "uploads")
	}
	return abs
}

type jobResponse struct {
	ID          string  `json:"id"`
	BucketID    string  `json:"bucketId"`
	Kind        string  `json:"kind"`
	State       string  `json:"state"`
	SourceRef   string  `json:"sourceRef,omitempty"`
	ErrorDetail *string `json:"errorDetail,omitempty"`
	CreatedAt   string  `json:"createdAt"`
	StartedAt   *string `json:"startedAt,omitempty"`
	FinishedAt  *string `json:"finishedAt,omitempty"`
}

// formatOptionalTime은 값이 있을 수 있는 시각을 응답용 문자열 포인터로 바꾼다.
//
// 값이 없으면 nil — 이 필드는 omitempty 라 본문에서 빠진다(지금 쓰는 표현을
// 유지한다, 지시 93 (가)). 값이 있으면 명세 2.6절 모양 문자열을 가리킨다.
func formatOptionalTime(t *time.Time) *string {
	if t == nil {
		return nil
	}
	s := apitime.Format(*t)
	return &s
}

// BucketStatus는 버킷별 인제스트 상태 목록을 반환한다
// (GET /buckets/{bucketId}/ingest/status — 화면 05).
func (h *Handler) BucketStatus(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	limit, err := pagination.ParseLimit(r)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}

	keys := []pagination.Key{
		{Column: "queued_at", Desc: true, Cast: "timestamptz"},
		{Column: "id"},
	}
	page, err := pagination.ParseCursorWithLimit(r.URL.Query().Get("cursor"), limit, keys)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}

	// 버킷 필터가 커서 조건 앞에 들어가므로 자리는 그 뒤부터 센다.
	page = page.WithStart(2)
	where, whereArgs := page.Where()
	args := append([]any{bucketID}, whereArgs...)

	rows, err := h.pool.Query(r.Context(),
		`SELECT id, bucket_id, kind::text, state::text, source_ref,
		        error_detail, queued_at, started_at, finished_at
		 FROM ingest_job WHERE bucket_id = $1`+where+`
		 ORDER BY `+page.OrderSQL()+`
		 LIMIT $`+strconv.Itoa(len(args)+1),
		append(args, page.FetchLimit())...)
	if err != nil {
		h.log.Error("인제스트 상태 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	items := []jobResponse{}
	for rows.Next() {
		var j jobResponse
		var queuedAt time.Time
		var startedAt, finishedAt *time.Time
		if err := rows.Scan(&j.ID, &j.BucketID, &j.Kind, &j.State, &j.SourceRef,
			&j.ErrorDetail, &queuedAt, &startedAt, &finishedAt); err != nil {
			h.log.Error("인제스트 행 스캔 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		j.CreatedAt = apitime.Format(queuedAt)
		j.StartedAt = formatOptionalTime(startedAt)
		j.FinishedAt = formatOptionalTime(finishedAt)
		items = append(items, j)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("인제스트 행 반복 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	hasMore := page.HasMore(len(items))

	// 초과분은 버린다 — 정한 건수만 돌려준다.
	if len(items) > page.Limit() {
		items = items[:page.Limit()]
	}

	// 커서는 이 쪽의 마지막 행(자른 뒤의 마지막)으로 만든다.
	// 초과분 행을 쓰면 그 행이 다음 쪽에서 빠진다.
	next := ""
	if hasMore && len(items) > 0 {
		last := items[len(items)-1]
		lastTime, terr := time.Parse(time.RFC3339Nano, last.CreatedAt)
		if terr != nil {
			h.log.Error("인제스트 커서 시각 해석 실패", terr)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		next = pagination.CursorOf(keys,
			[]string{lastTime.UTC().Format(time.RFC3339Nano), last.ID},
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

// GetJob은 잡 상태를 반환한다 (GET /ingest/jobs/{jobId}).
func (h *Handler) GetJob(w http.ResponseWriter, r *http.Request) {
	jobID := chi.URLParam(r, "jobId")

	var j jobResponse
	var queuedAt time.Time
	var startedAt, finishedAt *time.Time
	err := h.pool.QueryRow(r.Context(),
		`SELECT id, bucket_id, kind::text, state::text, source_ref,
		        error_detail, queued_at, started_at, finished_at
		 FROM ingest_job WHERE id = $1`, jobID).
		Scan(&j.ID, &j.BucketID, &j.Kind, &j.State, &j.SourceRef,
			&j.ErrorDetail, &queuedAt, &startedAt, &finishedAt)
	if err != nil {
		// 스펙 §2.4: 잡 없음은 404 — node-not-found 대신 bucket 컨텍스트의 표준 코드 재사용 금지.
		// 새 코드 추가는 API 명세 개정 필요 — 여기서는 기존 코드 중 가장 가까운 것으로 처리하고
		// 명세 §2.4에 job-not-found를 추가한다 (별도 커밋).
		problem.Write(w, problem.New(problem.CodeNotFound, http.StatusNotFound))
		return
	}
	j.CreatedAt = apitime.Format(queuedAt)
	j.StartedAt = formatOptionalTime(startedAt)
	j.FinishedAt = formatOptionalTime(finishedAt)

	_ = json.NewEncoder(w).Encode(j)
}

// CancelJob은 잡을 취소한다 (DELETE /ingest/jobs/{jobId}).
// 취소 가능한 상태: queued만 (실행 중 잡은 워커가 중단 지점까지 마친 후 취소됨 —
// 현재 워커는 잡 단위 실행이므로 queued만 허용).
// 지시 90 D-76: 멱등 — 없는 잡도 204를 낸다 (명세 §2.5). 취소 불가 상태 409는 유지.
// 지시 91 D-77: 이미 취소된 잡(cancelled)의 재호출도 204 — '이미 지워진 리소스는
// 404가 아니라 성공 코드를 낸다'(§2.5)에 맞춘 것이다. 지시 90의 '상태 조건 409 유지'
// 와 지시 91 (나)의 '같은 id 다시 = 204'가 충돌해 지시 91을 골랐다 (실행 중 409는 유지).
func (h *Handler) CancelJob(w http.ResponseWriter, r *http.Request) {
	jobID := chi.URLParam(r, "jobId")

	tag, err := h.pool.Exec(r.Context(),
		`UPDATE ingest_job SET state = 'cancelled', finished_at = now()
		 WHERE id = $1 AND state = 'queued'`, jobID)
	if err != nil {
		h.log.Error("잡 취소 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if tag.RowsAffected() == 0 {
		// 잡 없음 또는 취소 불가 상태.
		var state string
		err := h.pool.QueryRow(r.Context(),
			"SELECT state::text FROM ingest_job WHERE id = $1", jobID).Scan(&state)
		if err != nil {
			// 지시 90 D-76: 잡 없음은 204로 (멱등 — 명세 §2.5).
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if state == "cancelled" {
			// 지시 91 D-77: 이미 취소됨 — 다시 지우는 것이므로 204 (멱등).
			// 아무것도 바꾸지 않는다 (finished_at 을 다시 쓰지 않는다).
			w.WriteHeader(http.StatusNoContent)
			return
		}
		// 잡은 있지만 취소 불가 상태 (실행 중 등) — 409 유지.
		problem.Write(w, problem.New(problem.CodeConflict, http.StatusConflict))
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// ── 저장소 연결 · 문서 업로드 · 미리보기/커밋 (스펙 §4.5) ────────────────

type repoRequest struct {
	Path string `json:"path"`
	Name string `json:"name"`
}

// ConnectRepo는 저장소 연결 + 자동 인제스트 잡을 생성한다
// (POST /buckets/{bucketId}/ingest/repos — §5.3).
// 잡 실행은 Python 워커가 담당 (T-6) — 여기서는 잡 적재만.
// 지시 37 (B) D-28: 경로 검증을 추가하고, 추출 미지원 동안에는 잡을 만들지 않는다.
func (h *Handler) ConnectRepo(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	// 지시 98 D-84: 멱등 키 (명세 2.5절). 헤더가 없으면 아래가 그대로 돈다.
	idemKey, ok := idempotency.FromRequest(r)
	if !ok {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "Idempotency-Key 형식이 잘못되었습니다 (길이 1~128, 영문·숫자·밑줄·하이픈·마침표·쌍점)."
		problem.Write(w, p)
		return
	}

	var req repoRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.Path == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "저장소 경로(path)가 필요합니다."
		problem.Write(w, p)
		return
	}

	// 지시 37 (B) D-28: 경로 검증 — 원격 저장소 거부, 로컬 경로는 REPO_ROOT 아래만.
	resolvedPath, err := validateRepoPath(req.Path)
	if err != nil {
		var pathErr repoPathValidationError
		if errors.As(err, &pathErr) {
			p := problem.New(problem.CodeUnprocessable, http.StatusUnprocessableEntity)
			p.Detail = pathErr.message
			problem.Write(w, p)
			return
		}
		// 예상하지 못한 오류 — 내부 오류.
		h.log.Error("저장소 경로 검증 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 버킷 존재 확인
	var exists bool
	if err := h.pool.QueryRow(r.Context(),
		"SELECT EXISTS(SELECT 1 FROM bucket WHERE id = $1 AND state = 'active')", bucketID).
		Scan(&exists); err != nil || !exists {
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		return
	}

	// 지시 42 D-34: 저장소 인제스트 지원 — 잡을 만들고 202 반환.
	// 워커는 '{저장소}/graphify-out/graph.json'을 읽어 변환한다 (Graphify 자동 실행은 안 함).
	jobID, err := newJobID()
	if err != nil {
		h.log.Error("잡 ID 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 지시 98 D-84: 같은 키가 있으면 새 잡을 만들지 않고 기존 잡을 돌려준다.
	// 대상은 (버킷, 종류)다 — 종류가 다르면 같은 키라도 다른 작업이므로 409.
	if idemKey != "" {
		existing, found, err := h.findJobByKey(r, idemKey)
		if err != nil {
			h.log.Error("멱등 키 조회 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		if found {
			if !idempotency.SameTarget(existing.target(), []string{bucketID, "repository"}) {
				h.writeIdempotencyConflict(w)
				return
			}
			h.writeJobAccepted(w, existing)
			return
		}
	}

	// source_ref는 검증된 저장소 경로 — 워커가 이 경로 아래 graphify-out/graph.json을 읽음.
	if _, err := h.pool.Exec(r.Context(),
		`INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, queued_at, idempotency_key)
		 VALUES ($1, $2, 'repository', 'queued', $3, now(), $4)`,
		jobID, bucketID, resolvedPath, nullString(idemKey)); err != nil {
		// 지시 98 D-84: 동시 요청에서 유니크 위반이 나면 기존 행을 읽어 답한다.
		// 500을 내지 않는다 — 같은 키로 들어온 요청은 같은 잡을 받아야 한다.
		if existing, found, ferr := h.findJobByKey(r, idemKey); ferr == nil && found && idemKey != "" {
			if idempotency.SameTarget(existing.target(), []string{bucketID, "repository"}) {
				h.writeJobAccepted(w, existing)
				return
			}
			h.writeIdempotencyConflict(w)
			return
		}
		h.log.Error("저장소 인제스트 잡 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 워커 실행 — 기존 ingestrunner 경로 (실패해도 잡은 queued 상태 유지).
	if h.runner != nil {
		h.runner.Start(jobID)
	}

	h.writeJobAccepted(w, jobRow{ID: jobID, State: "queued", Kind: "repository"})
}

// jobRow는 인제스트 잡의 응답에 쓰는 부분이다.
//
// 새 잡은 핸들러가 만든 값을 넣고, 기존 잡(멱등 재전송)은 DB에서 읽은 값을 넣는다.
// 응답 모양은 두 경로가 같아야 한다 — 클라이언트는 둘을 구별하지 않는다.
type jobRow struct {
	ID       string
	State    string
	Kind     string
	BucketID string
}

// target은 멱등 대상이다 (명세 2.5절) — 버킷과 종류.
// 같은 키인데 이 두 값이 다르면 다른 작업이므로 409 로 답한다.
func (j jobRow) target() []string { return []string{j.BucketID, j.Kind} }

// writeJobAccepted는 잡 생성 성공 응답을 쓴다 (202 — 명세 2.5절의 재전송도 같은 코드).
func (h *Handler) writeJobAccepted(w http.ResponseWriter, row jobRow) {
	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"jobId":  row.ID,
		"status": row.State,
		"kind":   row.Kind,
	})
}

// writeIdempotencyConflict는 같은 키가 다른 대상을 가리킬 때의 응답이다 (명세 2.5절).
func (h *Handler) writeIdempotencyConflict(w http.ResponseWriter) {
	p := problem.New(problem.CodeIdempotencyKeyConflict, http.StatusConflict)
	p.Detail = "같은 멱등 키가 다른 대상에 이미 쓰였습니다."
	problem.Write(w, p)
}

// findJobByKey는 멱등 키에 이미 걸린 잡을 찾아 돌려준다.
//
// 반환: 행, 찾았는지, 오류. 찾지 못했으면 오류는 없다 — 그 경우는 새 잡을 만들
// 통이다. 상태는 지금 값이다(재전송은 기존 잡의 '현재 상태'를 돌려준다 — 명세 2.5절).
func (h *Handler) findJobByKey(r *http.Request, key string) (jobRow, bool, error) {
	if key == "" {
		return jobRow{}, false, nil
	}
	var row jobRow
	err := h.pool.QueryRow(r.Context(),
		`SELECT id, state::text, kind::text, bucket_id FROM ingest_job
		 WHERE idempotency_key = $1`, key).
		Scan(&row.ID, &row.State, &row.Kind, &row.BucketID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return jobRow{}, false, nil
		}
		return jobRow{}, false, err
	}
	return row, true, nil
}

// nullString은 빈 키를 NULL 로 보낸다 — 헤더 없는 요청은 열에 아무것도 넣지 않는다.
func nullString(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

type uploadSkip struct {
	Name   string `json:"name"`
	Reason string `json:"reason"`
}

type uploadJobEntry struct {
	JobID string `json:"jobId"`
	Name  string `json:"name"`
}

// UploadDocument는 문서 업로드 잡을 생성한다
// (POST /buckets/{bucketId}/ingest/documents — 화면 21, R-ING-1).
// 멀티파트(form 필드 'files', 반복)로 받고 파일당 1개 잡을 생성한다.
// 보안: 업로드 루트 아래에만 저장, 파일명 정리, 확장자 화이트리스트, UTF-8 텍스트 확인
// (API 명세 §4.5 v0.10, 보안 가이드 §4.2 경로 순회·§4.5 악성 파일).
// 원자성 (지시 11-D): 파일 저장 + 잡 INSERT를 트랜잭션으로 묶어 전부 성공할 때만 커밋.
// 실패 시 롤백 + 이번 요청이 만든 폴더 전체 삭제.
// 시맨틱 추출은 LLM 백엔드 필요 — 워커 소관.
func (h *Handler) UploadDocument(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	// 지시 98 D-84: 멱등 키 (명세 2.5절). 헤더가 없으면 아래가 그대로 돈다.
	// 파일 저장보다 먼저 본다 — 재전송이면 저장할 필요조차 없다.
	idemKey, ok := idempotency.FromRequest(r)
	if !ok {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "Idempotency-Key 형식이 잘못되었습니다 (길이 1~128, 영문·숫자·밑줄·하이픈·마침표·쌍점)."
		problem.Write(w, p)
		return
	}

	// 버킷 존재 확인 — 먼저 수행해 없는 버킷은 404 (업로드 파싱 전에 거부)
	var exists bool
	if err := h.pool.QueryRow(r.Context(),
		"SELECT EXISTS(SELECT 1 FROM bucket WHERE id = $1 AND state = 'active')", bucketID).
		Scan(&exists); err != nil || !exists {
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
		return
	}

	// 전체 요청 크기 제한 — 초과 시 MaxBytesError (413)
	r.Body = http.MaxBytesReader(w, r.Body, h.maxRequestSize)

	if err := r.ParseMultipartForm(h.maxRequestSize); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			p := problem.New(problem.CodeUploadTooLarge, http.StatusRequestEntityTooLarge)
			p.Detail = "업로드 요청이 너무 큽니다."
			problem.Write(w, p)
			return
		}
		// JSON 본문 등 멀티파트가 아닌 요청 — 400 (JSON {path} 입력은 폐기, API 명세 §4.5)
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "multipart/form-data 본문이 필요합니다 (필드 'files')."
		problem.Write(w, p)
		return
	}

	files := r.MultipartForm.File["files"]
	if len(files) == 0 {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "업로드 파일(files)이 필요합니다."
		problem.Write(w, p)
		return
	}
	if len(files) > h.maxFileCount {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "요청당 최대 파일 개수를 초과했습니다."
		problem.Write(w, p)
		return
	}

	skipped := []uploadSkip{}
	type savedFile struct {
		jobID string
		name  string // 저장된 안전 파일명 (응답 jobs[].name)
		dir   string // 이번 요청이 만든 폴더 (업로드 루트 아래 절대 경로)
	}
	var saved []savedFile
	// 이번 요청이 만든 모든 폴더 — 실패 시 전체 삭제 (지시 11-D).
	// 저장에 성공한 것만 saved에 있지만, 폴더는 저장 전에도 이미 만들어졌으므로
	// 생성 시점에 별도 추적한다.
	var createdDirs []string
	cleanup := func() {
		for _, d := range createdDirs {
			_ = os.RemoveAll(d)
		}
	}

	// 지시 98 D-84: 같은 키가 있으면 새 잡을 만들지 않고 기존 잡을 돌려준다.
	// 파일은 저장하지 않는다 — 재전송의 두 번째 파일은 남기면 안 된다(명세 2.5절).
	// 대상은 (버킷, 종류)다 — 종류는 이 연산에서 항상 'document' 이므로 버킷만 본다.
	if idemKey != "" {
		existingJobs, found, err := h.findDocumentJobsByKey(r, idemKey)
		if err != nil {
			h.log.Error("멱등 키 조회 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		if found {
			same := true
			for _, j := range existingJobs {
				if j.Kind != "document" || j.BucketID != bucketID {
					same = false
					break
				}
			}
			if !same {
				h.writeIdempotencyConflict(w)
				return
			}
			h.writeDocumentAccepted(w, existingJobs, skipped)
			return
		}
	}

	// 트랜잭션 (지시 11-D): 파일 저장 후 잡 INSERT들을 한 트랜잭션으로 묶는다.
	// 전부 성공해야 커밋 — 중간 실패 시 롤백 + 폴더 삭제.
	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		h.log.Error("트랜잭션 시작 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback(r.Context())
		}
	}()

	// 지시 113 D-99 4번 (b): 제외 패턴을 요청당 한 번 읽어 넘긴다.
	// 실패하면 빈 목록 — 내장 패턴만 적용된다 (loadExcludedPatterns 참고).
	userPatterns := h.loadExcludedPatterns(r.Context())

	for _, fh := range files {
		name, safeName, reason := h.validateUploadFile(fh, userPatterns)
		if reason != "" {
			// 형식(확장자) 불가 → skipped. 크기 초과는 413 (지시 11-F).
			if errors.Is(errUploadTooLarge, reasonError(reason)) {
				p := problem.New(problem.CodeUploadTooLarge, http.StatusRequestEntityTooLarge)
				p.Detail = "파일 크기가 한도를 초과합니다."
				problem.Write(w, p)
				return
			}
			skipped = append(skipped, uploadSkip{Name: name, Reason: reason})
			continue
		}

		jobID, err := newJobID()
		if err != nil {
			h.log.Error("잡 ID 생성 실패", err)
			cleanup()
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}

		// 저장 디렉터리: 업로드 루트/{jobId}/ — 잡별 격리
		dir := filepath.Join(h.uploadRoot, jobID)
		if err := os.MkdirAll(dir, 0o750); err != nil {
			h.log.Error("업로드 디렉터리 생성 실패", err)
			cleanup()
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		createdDirs = append(createdDirs, dir)

		dst := filepath.Join(dir, safeName)
		if err := h.saveUploadFile(fh, dst); err != nil {
			h.log.Error("업로드 파일 저장 실패", err)
			cleanup()
			if errors.Is(err, errUploadTooLarge) {
				p := problem.New(problem.CodeUploadTooLarge, http.StatusRequestEntityTooLarge)
				p.Detail = "파일 크기가 한도를 초과합니다."
				problem.Write(w, p)
			} else {
				problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			}
			return
		}
		saved = append(saved, savedFile{jobID: jobID, name: safeName, dir: dir})

		// source_ref는 업로드 루트 기준 상대 경로 — 워커가 루트와 조인해 읽음 (지시 11-A)
		relRef := filepath.Join(jobID, safeName)
		if _, err := tx.Exec(r.Context(),
			`INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, queued_at, idempotency_key)
			 VALUES ($1, $2, 'document', 'queued', $3, now(), $4)`,
			jobID, bucketID, relRef, nullString(idemKey)); err != nil {
			// 지시 98 D-84: 동시 요청에서 유니크 위반이 나면 기존 행을 읽어 답한다.
			// 이번 요청이 저장한 파일은 지운다 — 잡이 없으므로 남길 이유가 없다.
			if existingJobs, found, ferr := h.findDocumentJobsByKey(r, idemKey); ferr == nil && found && idemKey != "" {
				cleanup()
				same := true
				for _, j := range existingJobs {
					if j.Kind != "document" || j.BucketID != bucketID {
						same = false
						break
					}
				}
				if same {
					h.writeDocumentAccepted(w, existingJobs, skipped)
					return
				}
				h.writeIdempotencyConflict(w)
				return
			}
			h.log.Error("문서 업로드 잡 생성 실패", err)
			cleanup()
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
	}

	if len(saved) == 0 {
		// 전부 배제 — 400 (형식 불가)
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "업로드 가능한 파일이 없습니다 (허용: .md .markdown .txt, 최대 10MB)."
		p.Requirement = "R-ING-1"
		problem.Write(w, p)
		return
	}

	// 트랜잭션 커밋 — 전부 성공했을 때만 (지시 11-D)
	if err := tx.Commit(r.Context()); err != nil {
		h.log.Error("트랜잭션 커밋 실패", err)
		cleanup()
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	committed = true

	jobs := make([]uploadJobEntry, 0, len(saved))
	for _, s := range saved {
		jobs = append(jobs, uploadJobEntry{JobID: s.jobID, Name: s.name})
	}

	// 지시 22: 워커 실행기 호출 — 각 잡마다
	if h.runner != nil {
		for _, s := range saved {
			h.runner.Start(s.jobID)
		}
	}

	rows := make([]documentJob, 0, len(saved))
	for _, s := range saved {
		rows = append(rows, documentJob{ID: s.jobID, State: "queued", Kind: "document", BucketID: bucketID, Name: s.name})
	}
	h.writeDocumentAccepted(w, rows, skipped)
}

// documentJob은 문서 업로드 잡의 응답에 쓰는 부분이다.
//
// 새 잡은 핸들러가 만든 값을 넣고, 기존 잡(멱등 재전송)은 DB에서 읽은 값을 넣는다.
// Name은 응답 jobs[].name 이라 필요하다 — 기존 잡은 source_ref 뒷부분이 안전
// 파일명이다(저장할 때 잡 폴더 아래에 그 이름으로 넣었다).
type documentJob struct {
	ID       string
	State    string
	Kind     string
	BucketID string
	Name     string
}

// writeDocumentAccepted는 문서 업로드 성공 응답을 쓴다 (202 — 재전송도 같은 코드).
//
// 첫 잡의 식별자를 jobId 로도 내보낸다 — 기존 필드 유지 (지시 11-E).
func (h *Handler) writeDocumentAccepted(w http.ResponseWriter, rows []documentJob, skipped []uploadSkip) {
	jobs := make([]uploadJobEntry, 0, len(rows))
	for _, r := range rows {
		jobs = append(jobs, uploadJobEntry{JobID: r.ID, Name: r.Name})
	}
	if len(jobs) == 0 {
		// 방어가 있다 — 부르는 쪽이 빈 목록을 넘기지 않는다.
		jobs = append(jobs, uploadJobEntry{})
	}
	first := "queued"
	if rows[0].State != "" {
		first = rows[0].State
	}
	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"jobId":   jobs[0].JobID, // 기존 필드 유지 — 첫 잡 (지시 11-E)
		"status":  first,
		"kind":    "document",
		"count":   len(jobs),
		"jobs":    jobs,
		"skipped": skipped,
	})
}

// findDocumentJobsByKey는 멱등 키에 걸린 문서 잡을 찾아 돌려준다.
//
// 한 요청이 파일을 여러 개 받으면 잡도 여러 개가 생기므로 목록으로 받는다.
// 업로드 폴더 상대 경.SafeName을 응답 이름으로 쓴다.
func (h *Handler) findDocumentJobsByKey(r *http.Request, key string) ([]documentJob, bool, error) {
	if key == "" {
		return nil, false, nil
	}
	rows, err := h.pool.Query(r.Context(),
		`SELECT id, state::text, kind::text, bucket_id, source_ref
		 FROM ingest_job WHERE idempotency_key = $1 ORDER BY queued_at, id`, key)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	var out []documentJob
	for rows.Next() {
		var (
			j         documentJob
			sourceRef *string
		)
		if err := rows.Scan(&j.ID, &j.State, &j.Kind, &j.BucketID, &sourceRef); err != nil {
			return nil, false, err
		}
		// 저장할 때 잡 폴더 아래 안전 파일명으로 넣었다 — 뒷부분이 그 이름이다.
		if sourceRef != nil {
			if _, name, ok := strings.Cut(*sourceRef, "/"); ok {
				j.Name = name
			} else {
				j.Name = *sourceRef
			}
		}
		out = append(out, j)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	if len(out) == 0 {
		return nil, false, nil
	}
	return out, true, nil
}

// errUploadTooLarge는 파일 크기가 초과할 때 반환되는 sentinel 오류다.
var errUploadTooLarge = errors.New("파일 크기 초과")

// reasonError는 배제 사유 문자열을 대응 오류로 매핑한다.
// 크기 초과 사유는 errUploadTooLarge로 매핑돼 호출 측에서 413으로 변환한다 (지시 11-F).
func reasonError(reason string) error {
	if reason == "파일 크기가 한도를 초과합니다" {
		return errUploadTooLarge
	}
	return nil
}

// validateUploadFile은 업로드 파트의 파일명을 검증하고 안전한 이름을 돌려준다.
// 반환: (원본 파일명, 안전한 파일명, 배제 사유 ""). 사유가 비어 있지 않으면 배제.
// 보안: 경로 구분자·'..'·제어 문자 거부 또는 안전한 이름으로 치환 (보안 가이드 §4.2 경로 순회).
// 지시 113 D-99 4번 (b): 내장+사용자 제외 패턴을 확장자 검사보다 먼저 본다.
func (h *Handler) validateUploadFile(fh *multipart.FileHeader, userPatterns []string) (string, string, string) {
	orig := filepath.Base(fh.Filename) // 경로 주입 시도해도 마지막 성분만
	if orig == "" || orig == "." || orig == ".." {
		return fh.Filename, "", "잘못된 파일명"
	}

	// 제외 패턴 (지시 113 D-99 4번 (b)) — 확장자 검사보다 먼저.
	// 내장 시크릿 패턴은 항상, 사용자 패턴은 설정에서 받은 대로 적용한다.
	if excludepattern.MatchBuiltinAndUser(orig, userPatterns) {
		return orig, "", "제외 패턴"
	}

	// 확장자 화이트리스트 (대소문자 무시)
	ext := strings.ToLower(path.Ext(orig))
	if !allowedExtensions[ext] {
		return orig, "", "허용하지 않는 형식입니다 (허용: .md .markdown .txt)"
	}

	// 크기 제한 (헤더 기준 — 실제 저장 시 재확인)
	if fh.Size > h.maxFileSize {
		return orig, "", "파일 크기가 한도를 초과합니다"
	}

	// 안전한 이름으로 정리: 경로 구분자·'..'·제어 문자 제거
	safe := sanitizeFilename(orig)
	if safe == "" {
		return orig, "", "파일명을 사용할 수 없습니다"
	}
	return orig, safe, ""
}

// loadExcludedPatterns는 설정 테이블에서 인제스트 제외 패턴을 읽는다
// (지시 113 D-99 4번). 실패하면 빈 목록 — 내장 패턴만 적용된다.
// 설정 키는 저장 키 'ingestExcludedPatterns' (settinghandler 매핑).
// 로그에는 실패 사실만 남긴다 — 패턴 값 등 다른 것은 싣지 않는다.
func (h *Handler) loadExcludedPatterns(ctx context.Context) []string {
	var value []byte
	err := h.pool.QueryRow(ctx,
		"SELECT value FROM setting WHERE key = 'ingestExcludedPatterns'").
		Scan(&value)
	if err != nil {
		h.log.Warn("제외 패턴 설정 조회 실패 — 내장 패턴만 적용")
		return nil
	}
	if len(value) == 0 {
		return nil
	}
	var patterns []string
	if err := json.Unmarshal(value, &patterns); err != nil {
		h.log.Warn("제외 패턴 설정 파싱 실패 — 내장 패턴만 적용")
		return nil
	}
	return patterns
}

// sanitizeFilename은 파일명에서 위험 문자를 제거한다.
// 경로 구분자·제어 문자·유니코드 공백류는 '_'로 치환한다.
//
// '.'은 보존한다 (지시 53 통합 테스트가 caught한 결함 7).
// 예전 코드는 '.'도 '_'로 치환해서 '게이트설계.md'가 '게이트설계_md'가 됐다.
// 그 결과 확장자가 사라져 원문 맥락 조회(지시 44 D-37)가 항상
// '허용되지 않는 확장자'로 실패했다 — 업로드 문서는 원문 맥락이 전혀 안 나왔고,
// 업로드 응답의 파일명도 원본과 달랐다.
//
// 경로는 이미 validateUploadFile이 filepath.Base로 잘라 넘기고
// '.'·'..' 전용 이름은 거부한다. 여기서 '.'을 살려도 경로 순회는 불가하고,
// 연속된 점('..')만 '_'로 접어 나중에 이 함수가 다른 경로에 쓰여도 안전하다.
func sanitizeFilename(name string) string {
	var b strings.Builder
	for _, r := range name {
		switch {
		case r == '/' || r == '\\':
			b.WriteRune('_')
		case unicode.IsControl(r):
			b.WriteRune('_')
		case unicode.IsSpace(r):
			b.WriteRune('_')
		default:
			b.WriteRune(r)
		}
	}
	// 연속된 점 2개 이상을 '_'로 접는다 ('..' 성분 방지 — 반복 치환으로 모두 처리).
	collapsed := b.String()
	for strings.Contains(collapsed, "..") {
		collapsed = strings.ReplaceAll(collapsed, "..", "_")
	}
	if collapsed == "" {
		return ""
	}
	return collapsed
}

// saveUploadFile은 업로드 파트를 dst에 저장한다.
// 저장 중 크기 초과·내용 검증 실패 시 errUploadTooLarge 또는 오류를 반환하고 쓴 파일을 지운다.
// 검증: 파일당 한도 제한(io.LimitReader) + http.DetectContentType로 text/* 여부 확인.
func (h *Handler) saveUploadFile(fh *multipart.FileHeader, dst string) error {
	src, err := fh.Open()
	if err != nil {
		return err
	}
	defer src.Close()

	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o640)
	if err != nil {
		return err
	}
	defer out.Close()

	// 파일당 한도 제한 — 초과 시 부분 파일 제거
	limited := io.LimitReader(src, h.maxFileSize+1)
	written, err := io.Copy(out, limited)
	if err != nil {
		_ = os.Remove(dst)
		return err
	}
	if written > h.maxFileSize {
		_ = os.Remove(dst)
		return errUploadTooLarge
	}

	// 저장 후 검증: content type이 text/* + UTF-8 디코딩 검사 (바이너리 위장 텍스트 거부)
	if err := validateUTF8Text(dst); err != nil {
		_ = os.Remove(dst)
		return err
	}
	return nil
}

// validateUTF8Text는 파일이 유효한 UTF-8 텍스트인지 확인한다.
// http.DetectContentType으로 text/* 여부 + 전체 UTF-8 디코딩 검사.
func validateUTF8Text(path string) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	ct := http.DetectContentType(data)
	if !strings.HasPrefix(ct, "text/") {
		return errors.New("텍스트 파일이 아닙니다: " + ct)
	}
	// UTF-8 디코딩 검사 — 바이너리 위장 텍스트 거부
	if !utf8.Valid(data) {
		return errors.New("유효한 UTF-8 텍스트가 아닙니다")
	}
	return nil
}

// PreviewJob은 시맨틱 추출 결과 미리보기를 반환한다
// (POST /ingest/jobs/{jobId}/preview — 화면 21).
// 추출 파이프라인은 워커 소관 — 현재는 잡 상태와 미리보기 데이터 반환.
func (h *Handler) PreviewJob(w http.ResponseWriter, r *http.Request) {
	jobID := chi.URLParam(r, "jobId")

	var state string
	var preview []byte
	err := h.pool.QueryRow(r.Context(),
		"SELECT state::text, preview FROM ingest_job WHERE id = $1", jobID).
		Scan(&state, &preview)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeNotFound, http.StatusNotFound))
		return
	}

	// 워커는 {"nodes": [...]} 객체로 저장 (지시 18-1).
	// 지시 42 D-34: 저장소 ETL은 간선도 미리보기에 싣는다 — 조회도 함께 내보내야 한다.
	// 예전에는 노드만 읽어서 저장소 잡의 간선이 미리보기에서 사라져 보였다.
	// 지시 113 D-99 4번: 건너뛴 노드 수(skippedNodes)도 싣는다 — 미리보기에 그 수가 보인다.
	var previewObj struct {
		Nodes        []map[string]any `json:"nodes"`
		Edges        []map[string]any `json:"edges"`
		SkippedNodes int              `json:"skippedNodes"`
	}
	if len(preview) > 0 {
		if err := json.Unmarshal(preview, &previewObj); err != nil {
			h.log.Error("미리보기 파싱 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
	}
	nodes := previewObj.Nodes
	if nodes == nil {
		nodes = []map[string]any{}
	}
	edges := previewObj.Edges
	if edges == nil {
		edges = []map[string]any{}
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"jobId": jobID,
		"state": state,
		"preview": map[string]any{
			"nodes":        nodes,
			"edges":        edges,
			"skippedNodes": previewObj.SkippedNodes,
		},
		"meta": map[string]any{
			"note": "추출 결과는 워커가 생성 — 미리보기 검수 후 commit으로 적재 (R-ING-1)",
		},
	})
}

// gidShapeRe는 전역 gid 형식 정규식이다 — DB 스키마 is_gid와 동일 (지시 23 B3 ②).
// 미리보기의 gid가 어긋나면 400이고 아무것도 쓰지 않는다.
var gidShapeRe = regexp.MustCompile(`^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$`)

// commitPreview는 미리보기 JSON 구조다 — 워커가 저장한 {"nodes": [...], "edges": [...], "excludedGids": [...]}.
// 지시 41 D-33: 선택 적재를 위해 excludedGids를 같은 열에 함께 저장한다 (열 추가 금지).
// 지시 42 D-34: 간선을 위해 edges를 같은 열에 함께 저장한다 (열 추가 금지).
type commitPreview struct {
	Nodes        []previewNode `json:"nodes"`
	Edges        []previewEdge `json:"edges,omitempty"`
	ExcludedGids []string      `json:"excludedGids,omitempty"`
}

// previewEdge는 미리보기 간선 한 건이다 (지시 42 D-34) — 양 끝은 미리보기 노드의 gid.
type previewEdge struct {
	SrcGID        string  `json:"srcGid"`
	DstGID        string  `json:"dstGid"`
	EdgeType      string  `json:"edgeType"`
	ConfidenceTag string  `json:"confidenceTag"`
	Confidence    float64 `json:"confidence"`
	Source        string  `json:"source"`
}

// previewNode는 미리보기 노드 한 건이다.
type previewNode struct {
	GID           string  `json:"gid"`
	Label         string  `json:"label"`
	Type          string  `json:"type"`
	ConfidenceTag string  `json:"confidenceTag"`
	Confidence    float64 `json:"confidence"`
	Source        string  `json:"source"`
	Excerpt       string  `json:"excerpt"`
}

// CommitJob은 미리보기를 확정해 적재한다 (POST /ingest/jobs/{jobId}/commit — R-ING-1).
// 지시 23 B3 순서:
//  1. 잡이 preview_ready인지 확인 (아니면 409/404)
//  2. 미리보기 gid 전부 is_gid 검사 — 어긋나면 400, 아무것도 쓰지 않음
//  3. 그래프에 UpsertNodes (멱등 — 실패 시 잡은 preview_ready 유지, 502/500)
//  4. DB 트랜잭션: AMBIGUOUS 노드의 review_item 삽입 + 잡 committed
//  5. 위키 트리거
//
// 지시 41 D-33: 선택 적재 — 요청 본문에 {"excludedGids": ["gid1", ...]}이 있으면
// 제외한 노드는 그래프에도 검수 큐에도 넣지 않는다. 간선도 제외한 노드를 끝으로 하면
// 넣지 않는다. 제외한 목록은 미리보기 JSON의 excludedGids에 함께 저장한다 (열 추가 금지).
// 검증: 각 값은 gid 형식, 그 잡의 미리보기에 실제로 있는 gid, 최대 5000개, 중복은 무시.
// 전부 제외해 적재할 노드가 0이면 422.
//
// ③이 실패해도 ④는 안 했으므로 다시 커밋하면 된다. ④가 실패해도 ③은 멱등.
func (h *Handler) CommitJob(w http.ResponseWriter, r *http.Request) {
	jobID := chi.URLParam(r, "jobId")

	// 지시 41 D-33: 선택 적재 — 요청 본문을 먼저 읽는다 (없거나 빈 배열이면 전체 적재).
	var commitReq struct {
		ExcludedGids []string `json:"excludedGids"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&commitReq) // 본문 없거나 깨져도 전체 적재로 간주
	}
	excluded := make(map[string]bool)
	for _, gid := range commitReq.ExcludedGids {
		excluded[gid] = true
	}

	// ① 잡 조회 — preview_ready 확인
	var bucketID string
	var previewRaw []byte
	err := h.pool.QueryRow(r.Context(),
		"SELECT bucket_id, preview FROM ingest_job WHERE id = $1", jobID).
		Scan(&bucketID, &previewRaw)
	if err != nil {
		// 잡 없음
		problem.Write(w, problem.New(problem.CodeNotFound, http.StatusNotFound))
		return
	}

	var state string
	err = h.pool.QueryRow(r.Context(),
		"SELECT state::text FROM ingest_job WHERE id = $1", jobID).Scan(&state)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeNotFound, http.StatusNotFound))
		return
	}
	if state != "preview_ready" {
		p := problem.New(problem.CodeConflict, http.StatusConflict)
		p.Detail = "미리보기 준비(preview_ready) 상태에서만 커밋할 수 있습니다."
		problem.Write(w, p)
		return
	}

	// 미리보기 파싱
	var preview commitPreview
	if len(previewRaw) > 0 {
		if err := json.Unmarshal(previewRaw, &preview); err != nil {
			h.log.Error("미리보기 파싱 실패 (커밋)", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
	}

	// 지시 432 (D3): 만들어질 노드가 0건인 묶음은 거부한다 — 아무것도 쓰지 않는다.
	// 기존 422 계열 코드를 그대로 쓴다 (CodeUnprocessable). 이 검사가 없으면 0건 적재가
	// 성공으로 끝나 스토어 파일 없이 빈 버킷·깨진 스토어 행이 남는다 (조사 402 D3).
	if len(preview.Nodes) == 0 {
		p := problem.New(problem.CodeUnprocessable, http.StatusUnprocessableEntity)
		p.Detail = "적재할 노드가 없습니다. 파일 내용이나 추출 설정을 확인하세요."
		problem.Write(w, p)
		return
	}

	// 지시 41 D-33: 선택 적재 검증 — 미리보기에 실제로 있는 gid만 제외할 수 있다.
	// 최대 5000개, 전부 제외하면 422.
	if len(excluded) > 0 {
		if len(excluded) > 5000 {
			p := problem.New(problem.CodeUnprocessable, http.StatusUnprocessableEntity)
			p.Detail = "제외할 수 있는 gid는 최대 5000개입니다."
			problem.Write(w, p)
			return
		}

		// 미리보기에 있는 gid 집합을 만든다.
		previewGids := make(map[string]bool)
		for _, n := range preview.Nodes {
			previewGids[n.GID] = true
		}

		// 제외한 gid가 모두 미리보기에 있는지 확인.
		for gid := range excluded {
			if !gidShapeRe.MatchString(gid) {
				p := problem.New(problem.CodeUnprocessable, http.StatusUnprocessableEntity)
				p.Detail = "제외 gid 형식이 올바르지 않습니다 (is_gid)."
				problem.Write(w, p)
				return
			}
			if !previewGids[gid] {
				p := problem.New(problem.CodeUnprocessable, http.StatusUnprocessableEntity)
				p.Detail = "미리보기에 없는 gid를 제외할 수 없습니다."
				problem.Write(w, p)
				return
			}
		}

		// 전부 제외하면 422.
		nonExcluded := 0
		for _, n := range preview.Nodes {
			if !excluded[n.GID] {
				nonExcluded++
			}
		}
		if nonExcluded == 0 {
			p := problem.New(problem.CodeUnprocessable, http.StatusUnprocessableEntity)
			p.Detail = "모든 노드를 제외할 수는 없습니다."
			problem.Write(w, p)
			return
		}
	}

	// ② gid 검사 — 하나라도 어긋나면 400, 아무것도 쓰지 않음
	for _, n := range preview.Nodes {
		if !gidShapeRe.MatchString(n.GID) {
			p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
			p.Detail = "미리보기에 전역 gid 형식(is_gid)에 어긋나는 노드가 있습니다."
			problem.Write(w, p)
			return
		}
	}

	// 지시 23 B2: 커밋 전에 버킷 스토어가 없으면 만든다 — 그래프 적재 여부와 별개.
	if h.storeLoader != nil {
		if err := h.storeLoader.EnsureStore(r.Context(), bucketID); err != nil {
			h.log.Error("스토어 초기화 실패 (커밋)", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
	}

	// ③ 그래프 적재 — UpsertNodes (멱등)
	// 지시 41 D-33: 제외한 노드는 넣지 않는다.
	if h.graphWriter != nil && len(preview.Nodes) > 0 {
		nodes := make([]NodeInput, 0, len(preview.Nodes))
		for _, n := range preview.Nodes {
			if excluded[n.GID] {
				continue // 지시 41 D-33: 선택 적재 — 제외한 노드는 건너뛴다.
			}
			nodes = append(nodes, NodeInput{
				GID:           n.GID,
				Label:         n.Label,
				Kind:          n.Type,
				ConfidenceTag: n.ConfidenceTag,
				Confidence:    n.Confidence,
				Source:        n.Source,
				CreatedAt:     nowISO(),
				Excerpt:       n.Excerpt, // 지시 45 D-38: 발췌도 그래프에 저장
			})
		}
		if len(nodes) > 0 {
			if err := h.graphWriter.UpsertNodes(r.Context(), bucketID, nodes); err != nil {
				h.log.Error("그래프 적재 실패 (커밋)", err)
				// 잡은 preview_ready 그대로 — 다시 커밋 가능 (멱등)
				problem.Write(w, problem.New(problem.CodeStoreBusy, http.StatusBadGateway))
				return
			}
		}
	}

	// 지시 42 D-34: 간선 적재 — 미리보기에 edges가 있으면 적재한다.
	// 제외한 노드를 끝으로 가진 간선은 넣지 않는다 (지시 41 D-33과 맞물림).
	// 양 끝 gid가 스토어에 없으면 graphstore가 건너뛴다 (기존 규칙).
	if h.graphWriter != nil && len(preview.Edges) > 0 {
		edges := make([]EdgeInput, 0, len(preview.Edges))
		for _, e := range preview.Edges {
			if excluded[e.SrcGID] || excluded[e.DstGID] {
				continue // 지시 41 D-33 + 지시 42: 제외한 노드에 닿는 간선은 넣지 않는다.
			}
			edges = append(edges, EdgeInput{
				SrcGID:        e.SrcGID,
				DstGID:        e.DstGID,
				EdgeType:      e.EdgeType,
				ConfidenceTag: e.ConfidenceTag,
				Confidence:    e.Confidence,
				Source:        e.Source,
				CreatedAt:     nowISO(),
			})
		}
		if len(edges) > 0 {
			if err := h.graphWriter.UpsertEdges(r.Context(), bucketID, edges); err != nil {
				h.log.Error("간선 적재 실패 (커밋)", err)
				// 잡은 preview_ready 그대로 — 다시 커밋 가능 (멱등)
				problem.Write(w, problem.New(problem.CodeStoreBusy, http.StatusBadGateway))
				return
			}
		}
	}

	// ④ DB 트랜잭션: AMBIGUOUS 노드 검수 큐 삽입 + 잡 committed
	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		h.log.Error("커밋 트랜잭션 시작 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer func() { _ = tx.Rollback(r.Context()) }()

	// 지시 23 D-4: 검수 큐에는 AMBIGUOUS 노드만 올린다 (R-SEA-4).
	// 지시 41 D-33: 제외한 노드는 검수 큐에도 넣지 않는다.
	// 지시 43 D-35: 재인제스트로 같은 노드가 다시 와도 검수 큐에 중복 넣지 않는다 —
	// 같은 target_gid의 pending 항목이 있으면 건너뛴다 (고유 제약 위반 방지).
	for _, n := range preview.Nodes {
		if excluded[n.GID] {
			continue // 지시 41 D-33: 선택 적재 — 제외한 노드는 검수 큐에도 넣지 않는다.
		}
		if n.ConfidenceTag != "AMBIGUOUS" {
			continue
		}
		var pendingCount int
		if err := tx.QueryRow(r.Context(),
			`SELECT count(*) FROM review_item WHERE target_gid = $1 AND state = 'pending'`,
			n.GID).Scan(&pendingCount); err != nil {
			h.log.Error("검수 큐 중복 확인 실패 (커밋)", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		if pendingCount > 0 {
			continue // 이미 검수 대기 중 — 재인제스트로 덮어쓰지 않는다.
		}
		reviewID, err := newReviewID()
		if err != nil {
			h.log.Error("검수 항목 ID 생성 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		if _, err := tx.Exec(r.Context(),
			`INSERT INTO review_item (id, bucket_id, target_gid, target_kind,
			 confidence_at_submit, promoted_tag)
			 VALUES ($1, $2, $3, 'node', $4, 'EXTRACTED')`,
			reviewID, bucketID, n.GID, n.Confidence); err != nil {
			h.log.Error("검수 큐 적재 실패 (커밋)", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
	}

	// 지시 41 D-33: 제외한 목록을 미리보기 JSON에 함께 저장한다 (열 추가 금지).
	// 재구축 시 이 목록을 읽어 제외한 노드를 건너뛴다.
	if len(excluded) > 0 {
		excludedList := make([]string, 0, len(excluded))
		for gid := range excluded {
			excludedList = append(excludedList, gid)
		}
		preview.ExcludedGids = excludedList
		previewJSON, err := json.Marshal(preview)
		if err != nil {
			h.log.Error("미리보기 직렬화 실패 (커밋)", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		_, err = tx.Exec(r.Context(),
			`UPDATE ingest_job SET preview = $1 WHERE id = $2`, previewJSON, jobID)
		if err != nil {
			h.log.Error("미리보기 갱신 실패 (커밋)", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
	}

	// 잡 상태 전이 — 조건부 UPDATE로 동시 커밋 방지
	tag, err := tx.Exec(r.Context(),
		`UPDATE ingest_job SET state = 'committed', finished_at = now()
		 WHERE id = $1 AND state = 'preview_ready'`, jobID)
	if err != nil {
		h.log.Error("잡 커밋 전이 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if tag.RowsAffected() == 0 {
		// 동시에 다른 요청이 커밋함 — 409
		p := problem.New(problem.CodeConflict, http.StatusConflict)
		p.Detail = "미리보기 준비(preview_ready) 상태에서만 커밋할 수 있습니다."
		problem.Write(w, p)
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		h.log.Error("커밋 트랜잭션 커밋 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// ⑤ 위키 자동 재생성 트리거 (지시 12-B)
	if bucketID != "" && h.wikiTrigger != nil {
		h.wikiTrigger.Request(bucketID)
	}

	// 지시 28 D-15: 인제스트 커밋 성공 뒤 태그 재계산 요청 — 실패는 로그만 (태그는 파생물).
	if h.tagTrigger != nil {
		h.tagTrigger.Request()
	}

	// 지시 26 D-7 N1: 인제스트 커밋 성공 알림 — 발행 실패는 본 작업을 실패시키지 않는다 (D-8)
	if h.notifier != nil {
		h.publishCommitNotification(r.Context(), jobID, bucketID, len(preview.Nodes), h.countPendingReview(r.Context(), bucketID))
	}

	w.WriteHeader(http.StatusNoContent)
}

// publishCommitNotification은 인제스트 커밋 성공 알림을 발행한다 (지시 26 D-7 N1).
// 페이로드 생성은 ntfevent가 담당한다 (지시 31 D-20 — 재구축과 한 곳 공유).
// 발행 실패는 로그만 남기고 계속한다 (D-8 — 알림은 파생물).
func (h *Handler) publishCommitNotification(ctx context.Context, jobID, bucketID string, nodeCount, pendingCount int) {
	p := ntfevent.IngestCommitted(jobID, nodeCount, pendingCount)
	body, targetScreen := p.Body, &p.TargetScreen

	if err := h.notifier.Publish(ctx, p.EventKey, p.Level, p.Title, body, targetScreen, p.TargetParams, h.retention); err != nil {
		h.log.Error("알림 발행 실패 (인제스트 커밋)", err)
	}

	// 지시 26 D-7 N4: 검수 큐 임계 초과 알림 — 커밋으로 대기 수가 늘어난 직후 판정
	h.checkReviewThreshold(ctx, bucketID)
}

// checkReviewThreshold는 검수 큐 임계 초과 알림을 발행한다 (지시 26 D-7 N4).
// 임계 판정은 reviewstore.Stats의 규칙을 재사용한다 (기본 10건).
// 하루 한 번만 (eventKey에 날짜 포함).
func (h *Handler) checkReviewThreshold(ctx context.Context, bucketID string) {
	if h.notifier == nil {
		return
	}

	var pending int
	err := h.pool.QueryRow(ctx,
		"SELECT count(*) FROM review_item WHERE bucket_id = $1 AND state = 'pending'",
		bucketID).Scan(&pending)
	if err != nil {
		h.log.Error("검수 큐 대기 수 조회 실패", err)
		return
	}

	const threshold = 10 // reviewstore.Stats와 동일 규칙
	if pending <= threshold {
		return
	}

	eventKey := "review.threshold:" + bucketID + ":" + time.Now().UTC().Format("2006-01-02")
	title := "검수 큐 임계 초과"
	targetScreen := "/review"
	targetParams := []byte(`{"confidence":"AMBIGUOUS"}`)

	if err := h.notifier.Publish(ctx, eventKey, "action-required", title, nil, &targetScreen, targetParams, h.retention); err != nil {
		h.log.Error("알림 발행 실패 (검수 큐 임계)", err)
	}
}

// countPendingReview는 버킷의 검수 큐 대기 수를 반환한다.
func (h *Handler) countPendingReview(ctx context.Context, bucketID string) int {
	var count int
	err := h.pool.QueryRow(ctx,
		"SELECT count(*) FROM review_item WHERE bucket_id = $1 AND state = 'pending'",
		bucketID).Scan(&count)
	if err != nil {
		return 0
	}
	return count
}

// nowISO는 현재 시각을 ISO-8601 문자열로 반환한다.
func nowISO() string {
	return time.Now().UTC().Format(time.RFC3339)
}

// DisconnectRepo는 저장소 연결을 해제한다 (POST /ingest/repositories).
// 연결 해제는 잡 이력을 보존하고 후속 연결만 중단 — 원본 보존 원칙.
// 지시 37 (B) D-28: 경로 검증을 ConnectRepo와 동일하게 적용한다.
func (h *Handler) DisconnectRepo(w http.ResponseWriter, r *http.Request) {
	var req struct {
		BucketID string `json:"bucketId"`
		Path     string `json:"path"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.BucketID == "" || req.Path == "" {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 지시 37 (B) D-28: 경로 검증 — ConnectRepo와 동일.
	if _, err := validateRepoPath(req.Path); err != nil {
		var pathErr repoPathValidationError
		if errors.As(err, &pathErr) {
			p := problem.New(problem.CodeUnprocessable, http.StatusUnprocessableEntity)
			p.Detail = pathErr.message
			problem.Write(w, p)
			return
		}
		h.log.Error("저장소 경로 검증 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 해당 버킷+경로의 실행 중/대기 잡만 취소 — 이력 보존
	tag, err := h.pool.Exec(r.Context(),
		`UPDATE ingest_job SET state = 'cancelled', finished_at = now()
		 WHERE bucket_id = $1 AND kind = 'repository' AND source_ref = $2
		   AND state IN ('queued','running')`,
		req.BucketID, req.Path)
	if err != nil {
		h.log.Error("저장소 연결 해제 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"disconnected":  true,
		"cancelledJobs": tag.RowsAffected(),
	})
}

// newJobID는 인제스트 잡 ID를 생성한다 — 스키마 제약: job- + 크록포드 26자.
func newJobID() (string, error) {
	const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	buf := make([]byte, 26)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 26)
	for i, b := range buf {
		out[i] = crockford[int(b)%32]
	}
	return "job-" + string(out), nil
}

// newReviewID는 검수 항목 ID를 생성한다 — 스키마 제약: rev- + 크록포드 26자 (지시 23).
func newReviewID() (string, error) {
	const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	buf := make([]byte, 26)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 26)
	for i, b := range buf {
		out[i] = crockford[int(b)%32]
	}
	return "rev-" + string(out), nil
}

// ── 지시 37 (B) D-28: 저장소 연결 입력 검증 ────────────────────────────────
// 저장소 연결은 로컬 파일 시스템 경로나 원격 저장소 주소를 받는다.
// 원격 저장소(git@, https://, ssh:// 등)는 아직 지원하지 않으므로 거부한다.
// 로컬 경로는 환경변수 REPO_ROOT 아래에만 존재해야 하며, 경로 탈출을 시도하면 거부한다.

// repoPathValidationError는 저장소 경로 검증 실패다.
// 서버 절대 경로를 노출하지 않는다 (보안 — 절대 경로는 로그에도 싣지 않는다).
type repoPathValidationError struct {
	message string
}

func (e repoPathValidationError) Error() string {
	return e.message
}

// validateRepoPath는 저장소 경로를 검증한다.
// 반환: (검증된 절대 경로, 검증 오류).
// 검증 규칙:
//  1. 원격 저장소 주소('://', 'git@' 포함) → 거부 ('원격 저장소 주소는 아직 지원하지 않습니다')
//  2. REPO_ROOT 미설정 → 전부 거부 ('저장소 루트 미설정')
//  3. '..' 탈출 시도 → 거부 ('허용되지 않는 경로입니다')
//  4. 루트 밖 → 거부 ('허용되지 않는 경로입니다')
//  5. 존재하지 않는 경로 → 거부 ('존재하지 않는 경로입니다')
//  6. 디렉터리가 아닌 경우 → 거부 ('디렉터리가 아닙니다')
//  7. 통과해도 추출 미지원 동안에는 잡을 만들지 않는다 (호출자가 501 반환)
func validateRepoPath(input string) (string, error) {
	// 1. 원격 저장소 주소 거부.
	if strings.Contains(input, "://") || strings.Contains(input, "git@") {
		return "", repoPathValidationError{message: "원격 저장소 주소는 아직 지원하지 않습니다"}
	}

	// 2. REPO_ROOT 확인.
	repoRoot := os.Getenv("REPO_ROOT")
	if repoRoot == "" {
		return "", repoPathValidationError{message: "저장소 루트 미설정"}
	}

	// 루트 절대 경로화.
	absRoot, err := filepath.Abs(repoRoot)
	if err != nil {
		// 경로 변환 실패 — 절대 경로 노출 없이 거부.
		return "", repoPathValidationError{message: "허용되지 않는 경로입니다"}
	}

	// 심링크 해석 (루트 자체도 심링크일 수 있음).
	resolvedRoot, err := filepath.EvalSymlinks(absRoot)
	if err != nil {
		// 루트가 존재하지 않거나 접근 불가 — 거부.
		return "", repoPathValidationError{message: "허용되지 않는 경로입니다"}
	}

	// 입력 경로를 절대 경로로 변환 (상대 경로 허용 — REPO_ROOT 기준).
	absInput := input
	if !filepath.IsAbs(absInput) {
		absInput = filepath.Join(absRoot, absInput)
	}

	// 심링크 해석 후 루트 아래인지 확인.
	resolvedInput, err := filepath.EvalSymlinks(absInput)
	if err != nil {
		// 존재하지 않는 경로.
		return "", repoPathValidationError{message: "존재하지 않는 경로입니다"}
	}

	// 루트 아래인지 확인 (상대 경로로 비교해 '..' 탈출도 걸러냄).
	rel, err := filepath.Rel(resolvedRoot, resolvedInput)
	if err != nil || strings.HasPrefix(rel, "..") || rel == ".." {
		return "", repoPathValidationError{message: "허용되지 않는 경로입니다"}
	}

	// 디렉터리인지 확인.
	info, err := os.Stat(resolvedInput)
	if err != nil {
		return "", repoPathValidationError{message: "존재하지 않는 경로입니다"}
	}
	if !info.IsDir() {
		return "", repoPathValidationError{message: "디렉터리가 아닙니다"}
	}

	return resolvedInput, nil
}
