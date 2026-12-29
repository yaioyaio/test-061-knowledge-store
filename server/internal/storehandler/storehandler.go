// Package storehandler는 스토어 관리 엔드포인트를 구현한다.
// 규격: API 명세 §4.8 (스토어 관리 6종)
// 보안: 스토어 제어는 웹 전용 (R-APP-2) — 인증 세션 필요.
package storehandler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/apitime"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
	"github.com/yaioyaio/knowledge-studio/server/internal/storesvc"
)

// Handler는 스토어 라우트를 처리한다.
type Handler struct {
	svc  *storesvc.Service
	log  *logging.Logger
	pool *pgxpool.Pool // 재구축용 — 버킷·인제스트 잡·검수 조회 (지시 31 D-21)

	graph         GraphRebuilder // 재구축 그래프 작업 (지시 31) — nil이면 재구축 불가
	storeDir      string         // 스토어 파일 디렉토리 (기본 "stores")
	wikiTrigger   WikiTrigger    // 위키 트리거 (지시 12-B) — nil이면 생략
	tagTrigger    TagTrigger     // 태그 재계산 트리거 (지시 28 D-15) — nil이면 생략
	rebuildRunner RebuildRunner  // 재구축 실행기 (지시 31 테스트 주입용) — nil이면 기본
	linksDir      string         // 링크 기록 파일 디렉토리 (지시 36 A3 — 기본 "ws-local/links")
}

// 기본 링크 기록 디렉토리 — 테스트에서 임시 경로로 바꿔 쓰기 위한 상수다.
const defaultLinksDir = "ws-local/links"

// SetLinksDir은 링크 기록 파일 디렉토리를 주입한다 (지시 36 A3 테스트 주입용).
func (h *Handler) SetLinksDir(dir string) { h.linksDir = dir }

// New는 스토어 핸들러를 만든다.
func New(svc *storesvc.Service, log *logging.Logger) *Handler {
	return &Handler{svc: svc, log: log, storeDir: "stores"}
}

// RebuildNodeInput은 재구축 시 적재할 노드 입력이다 (graphstore.NodeInput과 동일 형태 — 인터페이스 분리 유지).
// 지시 45 D-38: 발췌(Excerpt) 추가.
type RebuildNodeInput struct {
	GID           string  `json:"gid"`
	Label         string  `json:"label"`
	Kind          string  `json:"kind"`
	ConfidenceTag string  `json:"confidenceTag"`
	Confidence    float64 `json:"confidence"`
	Source        string  `json:"source"`
	CreatedAt     string  `json:"createdAt"`
	Excerpt       string  `json:"excerpt"`
}

// GraphRebuilder는 재구축에 필요한 그래프 작업 인터페이스다.
// 구현체: cmd/studio의 어댑터 → graphstore.StoreManager.
type GraphRebuilder interface {
	UpsertNodes(ctx context.Context, bucketID string, nodes []RebuildNodeInput) error
	Promote(ctx context.Context, bucketID, gid, tag string, confidence float64) error
	// UpsertManualEdges는 수동 링크 간선을 다시 넣는다 (지시 36 A3 — 링크 기록 파일 복원).
	UpsertManualEdges(ctx context.Context, bucketID string, edges []RebuildEdgeInput) error
	// UpsertEdges는 인제스트 미리보기 간선을 다시 넣는다 (지시 42 D-34 — 간선 추출 지원).
	UpsertEdges(ctx context.Context, bucketID string, edges []RebuildEdgeInput) error
}

// RebuildEdgeInput은 재구축 시 다시 넣을 수동 링크 간선 한 건이다 (지시 36 A3).
// 양 끝은 gid로 지시하고 유형·생성 시각을 함께 담는다.
type RebuildEdgeInput struct {
	SrcGID    string `json:"srcGid"`
	DstGID    string `json:"dstGid"`
	EdgeType  string `json:"edgeType"`
	CreatedAt string `json:"createdAt"`
}

// WikiTrigger는 위키 자동 재생성 요청 인터페이스다. 구현체: wikitrigger.Trigger.
type WikiTrigger interface {
	Request(bucketID string)
}

// TagTrigger는 태그 재계산 요청 인터페이스다. 구현체: tagtrigger.Trigger.
type TagTrigger interface {
	Request()
}

// RebuildRunner는 재구축 실행 인터페이스다 (지시 31 — 테스트에서 실패 주입용).
// 기본 구현은 HandleRebuild의 내부 절차다.
type RebuildRunner interface {
	Run(ctx context.Context, bucketID string) (RebuildResult, error)
}

// SetPool은 재구축용 풀을 주입한다.
func (h *Handler) SetPool(p *pgxpool.Pool) { h.pool = p }

// SetGraphRebuilder는 재구축 그래프 작업기를 주입한다.
func (h *Handler) SetGraphRebuilder(g GraphRebuilder) { h.graph = g }

// SetWikiTrigger는 위키 트리거를 주입한다.
func (h *Handler) SetWikiTrigger(t WikiTrigger) { h.wikiTrigger = t }

// SetTagTrigger는 태그 재계산 트리거를 주입한다.
func (h *Handler) SetTagTrigger(t TagTrigger) { h.tagTrigger = t }

// SetRebuildRunner는 재구축 실행기를 주입한다 (테스트 전용 — 지시 31).
func (h *Handler) SetRebuildRunner(r RebuildRunner) { h.rebuildRunner = r }

// storeResponse는 스토어 상태 응답이다.
// 지시 56 W2: storePath를 싣지 않는다 — 스토어 폴더 절대 경로는 서버 정보다.
// 임시 폴더·설치 경로를 응답에 노출하지 않고 필요한 경우 로그에만 남긴다.
type storeResponse struct {
	BucketID    string  `json:"bucketId"`
	State       string  `json:"state"`
	PID         *int    `json:"pid,omitempty"`
	StartedAt   *string `json:"startedAt,omitempty"`
	LastSeenAt  *string `json:"lastSeenAt,omitempty"`
	ErrorDetail *string `json:"errorDetail,omitempty"`
}

func toResponse(st *storesvc.StoreInfo) storeResponse {
	resp := storeResponse{
		BucketID: st.BucketID,
		State:    st.State,
		PID:      st.PID,
	}
	if st.StartedAt != nil {
		s := apitime.Format(*st.StartedAt)
		resp.StartedAt = &s
	}
	if st.LastSeenAt != nil {
		s := apitime.Format(*st.LastSeenAt)
		resp.LastSeenAt = &s
	}
	resp.ErrorDetail = st.ErrorDetail
	return resp
}

// List는 스토어 목록을 반환한다 (GET /stores).
// List는 스토어 목록을 반환한다 (GET /stores).
//
// 쪽 나누기는 커서 기반이다 (명세 2.3절, 지시 97 D-83 (가)). 기존 키(items,
// count)는 그대로 두고 nextCursor·hasMore을 덧붙인다. 예전에는 건수 제한이
// 없어 전부 가져왔다 — 이제 기본 50이고 최대 200이다.
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	limit, err := pagination.ParseLimit(r)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}

	stores, next, hasMore, err := h.svc.ListPaged(r.Context(), limit, r.URL.Query().Get("cursor"))
	if err != nil {
		if errors.Is(err, pagination.ErrBadCursor) {
			h.writeBadRequest(w, r, err)
			return
		}
		h.log.Error("스토어 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	items := make([]storeResponse, 0, len(stores))
	for _, st := range stores {
		items = append(items, toResponse(&st))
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

// Get은 스토어 상세를 반환한다 (GET /stores/{bucketId}).
func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	st, err := h.svc.Get(r.Context(), bucketID)
	if err != nil {
		if err == storesvc.ErrStoreNotFound {
			problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
			return
		}
		h.log.Error("스토어 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_ = json.NewEncoder(w).Encode(toResponse(st))
}

// Start는 스토어를 기동한다 (POST /stores/{bucketId}/start).
func (h *Handler) Start(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	st, err := h.svc.Start(r.Context(), bucketID)
	if err != nil {
		h.writeStoreError(w, err)
		return
	}

	_ = json.NewEncoder(w).Encode(toResponse(st))
}

// Stop은 스토어를 중지한다 (POST /stores/{bucketId}/stop).
func (h *Handler) Stop(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	st, err := h.svc.Stop(r.Context(), bucketID)
	if err != nil {
		h.writeStoreError(w, err)
		return
	}

	_ = json.NewEncoder(w).Encode(toResponse(st))
}

// Restart는 스토어를 재시작한다 (POST /stores/{bucketId}/restart).
func (h *Handler) Restart(w http.ResponseWriter, r *http.Request) {
	bucketID := chi.URLParam(r, "bucketId")

	st, err := h.svc.Restart(r.Context(), bucketID)
	if err != nil {
		h.writeStoreError(w, err)
		return
	}

	_ = json.NewEncoder(w).Encode(toResponse(st))
}

// writeStoreError는 스토어 오류를 HTTP 응답으로 변환한다.
func (h *Handler) writeStoreError(w http.ResponseWriter, err error) {
	switch err {
	case storesvc.ErrStoreNotFound:
		problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
	case storesvc.ErrStoreArchived:
		p := problem.New(problem.CodeBucketArchived, http.StatusConflict)
		p.Detail = "아카이브된 스토어는 제어할 수 없습니다."
		problem.Write(w, p)
	case storesvc.ErrStoreAlreadyRunning:
		p := problem.New(problem.CodeStoreBusy, http.StatusConflict)
		p.Detail = "이미 기동 중인 스토어입니다."
		problem.Write(w, p)
	case storesvc.ErrStoreNotRunning:
		p := problem.New(problem.CodeStoreBusy, http.StatusConflict)
		p.Detail = "기동 중이 아닌 스토어입니다."
		problem.Write(w, p)
	default:
		h.log.Error("스토어 작업 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
	}
}
