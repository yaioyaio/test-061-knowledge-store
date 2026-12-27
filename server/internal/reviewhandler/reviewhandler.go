// Package reviewhandler는 검수 큐 엔드포인트를 구현한다.
// 규격: API 명세 §4.6 — 목록·통계·승인·거부.
package reviewhandler

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
	"github.com/yaioyaio/knowledge-studio/server/internal/reviewstore"
)

// Handler는 검수 큐 요청을 처리한다.
type Handler struct {
	store *reviewstore.Store
	// graphStores는 노드 신뢰도 승격용 스토어 매니저다 (F6 — nil이면 메타데이터만).
	graphStores GraphStore
	log         *logging.Logger
	wikiTrigger WikiTrigger // 위키 자동 재생성 트리거 (지시 12-B) — nil이면 트리거 안 함
}

// WikiTrigger는 위키 자동 재생성 요청 인터페이스다. 구현체: wikitrigger.Trigger.
type WikiTrigger interface {
	Request(bucketID string)
}

// GraphStore는 검수 승격 시 노드 신뢰도를 갱신하는 인터페이스다.
// 구현체: graphstore.StoreManager.
type GraphStore interface {
	Promote(ctx context.Context, bucketID, gid, tag string, confidence float64) error
}

// New는 검수 큐 핸들러를 생성한다. graphStores는 선택 (nil 허용).
func New(store *reviewstore.Store, log *logging.Logger, graphStores GraphStore, wikiTrigger WikiTrigger) *Handler {
	return &Handler{store: store, graphStores: graphStores, log: log, wikiTrigger: wikiTrigger}
}

type itemResponse struct {
	ID                 string   `json:"id"`
	BucketID           string   `json:"bucketId"`
	TargetGID          string   `json:"targetGid"`
	TargetKind         string   `json:"targetKind"`
	ConfidenceAtSubmit *float64 `json:"confidenceAtSubmit"` // 스키마상 NULL 가능
	PromotedTag        string   `json:"promotedTag"`
	CreatedAt          string   `json:"createdAt"`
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
		if err == reviewstore.ErrAlreadyDecided {
			// 지시 18-2: 이미 판정됨 — 409
			p := problem.New(problem.CodeStoreBusy, http.StatusConflict)
			p.Detail = "이미 판정된 검수 항목입니다."
			problem.Write(w, p)
			return
		}
		h.log.Error("검수 승인 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 노드 신뢰도 실제 승격 (F6) — 스토어가 있으면 Relate 노드 갱신
	if h.graphStores != nil {
		bucketID := bucketFromGID(gid)
		if bucketID != "" {
			if err := h.graphStores.Promote(r.Context(), bucketID, gid, tag, conf); err != nil {
				h.log.Error("노드 신뢰도 승격 실패 (검수 승인)", err)
				// 승격 실패가 큐 결정을 무효화하지는 않는다 — 재시도 가능 (멱등 SET)
			}
			// 위키 자동 재생성 트리거 (지시 12-B) — 검수 승인은 그래프 변경
			if h.wikiTrigger != nil {
				h.wikiTrigger.Request(bucketID)
			}
		}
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
		if err == reviewstore.ErrAlreadyDecided {
			// 지시 18-2: 이미 판정됨 — 409
			p := problem.New(problem.CodeStoreBusy, http.StatusConflict)
			p.Detail = "이미 판정된 검수 항목입니다."
			problem.Write(w, p)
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
	// 편집 신뢰도를 응답에 반영 (스토어 반환값은 판정 확정용)
	conf = req.Confidence

	// 노드 신뢰도 실제 갱신 (F6) — 편집값(태그·신뢰도)을 Relate 노드에 반영
	if h.graphStores != nil {
		bucketID := bucketFromGID(gid)
		if bucketID != "" {
			if err := h.graphStores.Promote(r.Context(), bucketID, gid, tag, req.Confidence); err != nil {
				h.log.Error("노드 신뢰도 갱신 실패 (검수 편집)", err)
			}
			// 위키 자동 재생성 트리거 (지시 12-B) — 검수 편집도 그래프 변경
			if h.wikiTrigger != nil {
				h.wikiTrigger.Request(bucketID)
			}
		}
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"gid":           gid,
		"confidenceTag": tag,
		"confidence":    conf,
	})
}

// bucketFromGID는 gid에서 버킷 ID를 추출한다 (R-ID-1: ws{N}:{bucket}:{node}).
func bucketFromGID(gid string) string {
	parts := strings.SplitN(gid, ":", 3)
	if len(parts) != 3 {
		return ""
	}
	return parts[1]
}
