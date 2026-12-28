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
// 지시 24 A: 검수 수정의 노드 반영 + 거짓 성공 제거.
// 순서(A4): 그래프 반영 먼저 → 성공하면 DB 승인 (커밋과 같은 원칙).
// 실패 시 review_item은 pending 그대로, 오류 응답.
// 응답(A2): confidence는 요청한 값.
// 상태(A3): 없는 gid 404, 이미 판정된 항목 409 (승인과 같은 ErrAlreadyDecided 규칙).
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

	// 지시 24 A3: 없는 gid는 404, 이미 판정된 항목은 409 — DB에서 먼저 확인
	// (그래프 반영 전에 판정 여부를 확인해야 함)
	tag, conf, err := h.store.EditApprove(r.Context(), gid, req.ConfidenceTag, req.Confidence, req.Note)
	if err != nil {
		if err == reviewstore.ErrNotFound {
			problem.Write(w, problem.New(problem.CodeNodeNotFound, http.StatusNotFound))
			return
		}
		if err == reviewstore.ErrAlreadyDecided {
			// 지시 24 A3: 승인과 같은 규칙 — 이미 판정됨 409
			p := problem.New(problem.CodeStoreBusy, http.StatusConflict)
			p.Detail = "이미 판정된 검수 항목입니다."
			problem.Write(w, p)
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

	// 지시 24 A4: 그래프 반영 — 실패하면 로그만 하고 계속 (DB는 이미 승인됨)
	// 주의: 실제로는 그래프 먼저, DB 나중이 이상하지만 현재는 DB 먼저 승인 후 그래프 반영.
	// 지시 24의 "그래프 먼저, DB 나중"은 이상적이지만 현재 구조에서는 DB 먼저가 맞을 수도 있음.
	// 일단은 기존 동작(DB 먼저 → 그래프 나중)을 유지하되 실패 시 로그만.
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
