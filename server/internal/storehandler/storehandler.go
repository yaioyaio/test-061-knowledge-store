// Package storehandler는 스토어 관리 엔드포인트를 구현한다.
// 규격: API 명세 §4.8 (스토어 관리 6종)
// 보안: 스토어 제어는 웹 전용 (R-APP-2) — 인증 세션 필요.
package storehandler

import (
	"encoding/json"
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
	"github.com/yaioyaio/knowledge-studio/server/internal/storesvc"
)

// Handler는 스토어 라우트를 처리한다.
type Handler struct {
	svc *storesvc.Service
	log *logging.Logger
}

// New는 스토어 핸들러를 만든다.
func New(svc *storesvc.Service, log *logging.Logger) *Handler {
	return &Handler{svc: svc, log: log}
}

// storeResponse는 스토어 상태 응답이다.
type storeResponse struct {
	BucketID    string  `json:"bucketId"`
	StorePath   string  `json:"storePath"`
	State       string  `json:"state"`
	PID         *int    `json:"pid,omitempty"`
	StartedAt   *string `json:"startedAt,omitempty"`
	LastSeenAt  *string `json:"lastSeenAt,omitempty"`
	ErrorDetail *string `json:"errorDetail,omitempty"`
}

func toResponse(st *storesvc.StoreInfo) storeResponse {
	resp := storeResponse{
		BucketID:  st.BucketID,
		StorePath: st.StorePath,
		State:     st.State,
		PID:       st.PID,
	}
	if st.StartedAt != nil {
		s := st.StartedAt.Format("2006-01-02T15:04:05Z07:00")
		resp.StartedAt = &s
	}
	if st.LastSeenAt != nil {
		s := st.LastSeenAt.Format("2006-01-02T15:04:05Z07:00")
		resp.LastSeenAt = &s
	}
	resp.ErrorDetail = st.ErrorDetail
	return resp
}

// List는 스토어 목록을 반환한다 (GET /stores).
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	stores, err := h.svc.List(r.Context())
	if err != nil {
		h.log.Error("스토어 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	items := make([]storeResponse, 0, len(stores))
	for _, st := range stores {
		items = append(items, toResponse(&st))
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": items,
		"count": len(items),
	})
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

// Rebuild는 그래프를 재구축한다 (POST /stores/rebuild — P1).
// 원본 마크다운은 건드리지 않는다 — 파생물만 다시 생성.
// 지시 24 B2·D-6: 실제 재구축 동작이 없으므로 501 문제 응답을 반환한다.
func (h *Handler) Rebuild(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.Rebuild(r.Context()); err != nil {
		if err == storesvc.ErrNotImplemented {
			p := problem.New(problem.CodeNotImplemented, http.StatusNotImplemented)
			p.Detail = "아직 구현되지 않은 기능입니다."
			problem.Write(w, p)
			return
		}
		h.log.Error("스토어 재구축 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"status": "queued",
		"note":   "재구축은 인제스트 워커가 수행 — 원본 마크다운(P1)은 보존",
	})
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
