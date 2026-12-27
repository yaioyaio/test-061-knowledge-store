// Package reviewhandler는 검수 큐 엔드포인트를 구현한다.
// 규격: API 명세 §4.6 — 목록·통계·승인·거부.
package reviewhandler

import (
	"encoding/json"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
	"github.com/yaioyaio/knowledge-studio/server/internal/reviewstore"
)

// Handler는 검수 큐 요청을 처리한다.
type Handler struct {
	store *reviewstore.Store
	log   *logging.Logger
}

// New는 검수 큐 핸들러를 생성한다.
func New(store *reviewstore.Store, log *logging.Logger) *Handler {
	return &Handler{store: store, log: log}
}

type itemResponse struct {
	ID                 string  `json:"id"`
	BucketID           string  `json:"bucketId"`
	TargetGID          string  `json:"targetGid"`
	TargetKind         string  `json:"targetKind"`
	ConfidenceAtSubmit float64 `json:"confidenceAtSubmit"`
	PromotedTag        string  `json:"promotedTag"`
	CreatedAt          string  `json:"createdAt"`
}

// List는 검수 대상 목록을 반환한다 (GET /review/queue).
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	limit := 50
	if l := r.URL.Query().Get("limit"); l != "" {
		if parsed, err := strconv.Atoi(l); err == nil && parsed > 0 {
			limit = parsed
		}
	}

	items, err := h.store.List(r.Context(), r.URL.Query().Get("bucketId"), limit)
	if err != nil {
		h.log.Error("검수 큐 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	resps := make([]itemResponse, 0, len(items))
	for _, it := range items {
		resps = append(resps, itemResponse{
			ID:                 it.ID,
			BucketID:           it.BucketID,
			TargetGID:          it.TargetGID,
			TargetKind:         it.TargetKind,
			ConfidenceAtSubmit: it.ConfidenceAtSubmit,
			PromotedTag:        it.PromotedTag,
			CreatedAt:          it.CreatedAt,
		})
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": resps,
		"count": len(resps),
	})
}

// Stats는 큐 통계를 반환한다 (GET /review/queue/stats).
func (h *Handler) Stats(w http.ResponseWriter, r *http.Request) {
	stats, err := h.store.Stats(r.Context())
	if err != nil {
		h.log.Error("검수 큐 통계 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	_ = json.NewEncoder(w).Encode(stats)
}

// Approve는 승인한다 (POST /review/items/{gid}/approve).
// 응답: 승격된 태그와 신뢰도 (스펙 §4.6 예시와 동일).
func (h *Handler) Approve(w http.ResponseWriter, r *http.Request) {
	gid := chi.URLParam(r, "gid")

	tag, conf, err := h.store.Approve(r.Context(), gid)
	if err != nil {
		if err == reviewstore.ErrNotFound {
			problem.Write(w, problem.New(problem.CodeNodeNotFound, http.StatusNotFound))
			return
		}
		h.log.Error("검수 승인 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"gid":           gid,
		"confidenceTag": tag,
		"confidence":    conf,
	})
}

// Reject는 거부한다 (POST /review/items/{gid}/reject) — 원본 보존 (F6).
func (h *Handler) Reject(w http.ResponseWriter, r *http.Request) {
	gid := chi.URLParam(r, "gid")

	if err := h.store.Reject(r.Context(), gid); err != nil {
		if err == reviewstore.ErrNotFound {
			problem.Write(w, problem.New(problem.CodeNodeNotFound, http.StatusNotFound))
			return
		}
		h.log.Error("검수 거부 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

type editRequest struct {
	ConfidenceTag string  `json:"confidenceTag"`
	Confidence    float64 `json:"confidence"`
	Note          string  `json:"note"`
}

// Edit은 수정 후 승인한다 (POST /review/items/{gid}/edit — F6).
// 승격 태그는 판정 이력에 반영되고 즉시 승인된다.
// 신뢰도·유형의 노드 계층 수정은 Relate 스토어 연동 후속 — 현재는 메타데이터만.
func (h *Handler) Edit(w http.ResponseWriter, r *http.Request) {
	gid := chi.URLParam(r, "gid")

	var req editRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.ConfidenceTag == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "confidenceTag가 필요합니다."
		problem.Write(w, p)
		return
	}
	if req.Confidence < 0 || req.Confidence > 1 {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "신뢰도는 0~1 범위입니다."
		problem.Write(w, p)
		return
	}

	tag, conf, err := h.store.EditApprove(r.Context(), gid, req.ConfidenceTag, req.Note)
	if err != nil {
		if err == reviewstore.ErrNotFound {
			problem.Write(w, problem.New(problem.CodeNodeNotFound, http.StatusNotFound))
			return
		}
		if err == reviewstore.ErrInvalidTag {
			p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
			p.Detail = "confidenceTag는 EXTRACTED|INFERRED|AMBIGUOUS 중 하나여야 합니다."
			problem.Write(w, p)
			return
		}
		h.log.Error("검수 편집 승인 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"gid":           gid,
		"confidenceTag": tag,
		"confidence":    conf,
	})
}