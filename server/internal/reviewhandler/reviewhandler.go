// Package reviewhandler는 검수 큐 엔드포인트를 구현한다.
// 규격: API 명세 §4.6 — 목록·통계·승인·거부.
package reviewhandler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
	"github.com/yaioyaio/knowledge-studio/server/internal/pathparam"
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
	tagTrigger  TagTrigger  // 태그 재계산 트리거 (지시 28 D-15) — nil이면 트리거 안 함
}

// WikiTrigger는 위키 자동 재생성 요청 인터페이스다. 구현체: wikitrigger.Trigger.
type WikiTrigger interface {
	Request(bucketID string)
}

// TagTrigger는 태그 재계산 요청 인터페이스다. 구현체: tagtrigger.Trigger.
type TagTrigger interface {
	Request()
}

// GraphStore는 검수 승격 시 노드 신뢰도를 갱신하는 인터페이스다.
// 구현체: graphstore.StoreManager.
type GraphStore interface {
	Promote(ctx context.Context, bucketID, gid, tag string, confidence float64) error
}

// NodeLookup은 검수 대상 노드의 이름·지금 신뢰도 표기를 읽는 선택 인터페이스다 (지시 466).
// graphstore.StoreManager가 구현한다. GraphStore가 이것을 구현하지 않으면 두 값은 null이다.
type NodeLookup interface {
	Query(ctx context.Context, bucketID, viewName string, params map[string]any) ([]graphstore.NodeResult, error)
}

// New는 검수 큐 핸들러를 생성한다. graphStores는 선택 (nil 허용).
func New(store *reviewstore.Store, log *logging.Logger, graphStores GraphStore, wikiTrigger WikiTrigger) *Handler {
	return &Handler{store: store, graphStores: graphStores, log: log, wikiTrigger: wikiTrigger}
}

// SetTagTrigger는 태그 재계산 트리거를 주입한다 (지시 28 D-15).
func (h *Handler) SetTagTrigger(t TagTrigger) {
	h.tagTrigger = t
}

type itemResponse struct {
	ID                 string   `json:"id"`
	BucketID           string   `json:"bucketId"`
	TargetGID          string   `json:"targetGid"`
	TargetKind         string   `json:"targetKind"`
	ConfidenceAtSubmit *float64 `json:"confidenceAtSubmit"` // 스키마상 NULL 가능
	PromotedTag        string   `json:"promotedTag"`
	Label              *string  `json:"label"`         // 노드 이름 — 그래프에서 못 읽으면 null (지시 466)
	ConfidenceTag      *string  `json:"confidenceTag"` // 지금 신뢰도 표기 — 못 읽으면 null (지시 466)
	CreatedAt          string   `json:"createdAt"`
}

// List는 검수 대상 목록을 반환한다 (GET /review/queue).
//
// 쪽 나누기는 커서 기반이다 (명세 2.3절, 지시 96 D-82 (가)). 기존 키(items,
// count)는 그대로 두고 nextCursor·hasMore을 덧붙인다. count는 예전과 같게
// 이 쪽의 건수다. 기존 기본값 50은 명세와 같았다.
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	limit, err := pagination.ParseLimit(r)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}

	items, next, hasMore, err := h.store.ListPaged(r.Context(), r.URL.Query().Get("bucketId"), limit, r.URL.Query().Get("cursor"))
	if err != nil {
		if errors.Is(err, pagination.ErrBadCursor) {
			h.writeBadRequest(w, r, err)
			return
		}
		h.log.Error("검수 큐 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 지시 466: 노드 이름·지금 신뢰도 표기를 그래프에서 읽어 싣는다. 못 읽으면 null 로 둔다
	// (목록 자체는 실패시키지 않는다). 한 쪽은 최대 200건이라 항목마다 한 번 조회한다.
	lookup, _ := h.graphStores.(NodeLookup)
	resps := make([]itemResponse, 0, len(items))
	for _, it := range items {
		resp := itemResponse{
			ID:                 it.ID,
			BucketID:           it.BucketID,
			TargetGID:          it.TargetGID,
			TargetKind:         it.TargetKind,
			ConfidenceAtSubmit: it.ConfidenceAtSubmit,
			PromotedTag:        it.PromotedTag,
			CreatedAt:          it.CreatedAt,
		}
		if lookup != nil && it.TargetKind == "node" {
			nodes, qerr := lookup.Query(r.Context(), it.BucketID, "node_detail", map[string]any{"gid": it.TargetGID})
			if qerr == nil && len(nodes) > 0 {
				label, tag := nodes[0].Label, nodes[0].ConfidenceTag
				resp.Label = &label
				resp.ConfidenceTag = &tag
			}
		}
		resps = append(resps, resp)
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items":      resps,
		"count":      len(resps),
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
// 지시 25: DB 트랜잭션 안에서 그래프 승격을 수행한다 — 실패하면 롤백되고
// 항목은 pending으로 남아 다시 시도할 수 있다. 핸들러는 502로 변환한다.
func (h *Handler) Approve(w http.ResponseWriter, r *http.Request) {
	gid := pathparam.Get(r, "gid")

	// 지시 25: 그래프 반영 콜백 — graphStores가 nil이면 콜백 없이 DB만 갱신
	var callback func(ctx context.Context) error
	bucketID := bucketFromGID(gid)
	if h.graphStores != nil && bucketID != "" {
		callback = func(cbCtx context.Context) error {
			return h.graphStores.Promote(cbCtx, bucketID, gid, "EXTRACTED", 1.0)
		}
	}

	tag, conf, err := h.store.Approve(r.Context(), gid, callback)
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
		// 지시 25: 그래프 반영 실패 — 502 (본문에 내부 경로·명령을 싣지 않는다)
		// 항목은 pending으로 롤백돼 있으므로 다시 시도할 수 있다.
		if callback != nil {
			h.log.Error("노드 신뢰도 승격 실패 (검수 승인) — 항목은 대기 상태로 유지", err)
			p := problem.New(problem.CodeStoreBusy, http.StatusBadGateway)
			p.Detail = "그래프 반영에 실패했습니다. 항목은 대기 상태로 남아 있습니다."
			problem.Write(w, p)
			return
		}
		h.log.Error("검수 승인 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 위키 자동 재생성 트리거 (지시 12-B) — 승인이 성공한 경우에만
	if h.wikiTrigger != nil && bucketID != "" {
		h.wikiTrigger.Request(bucketID)
	}

	// 지시 28 D-15: 검수 판정 성공 뒤 태그 재계산 요청 — 실패는 로그만 (태그는 파생물).
	if h.tagTrigger != nil {
		h.tagTrigger.Request()
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"gid":           gid,
		"confidenceTag": tag,
		"confidence":    conf,
	})
}

// Reject는 거부한다 (POST /review/items/{gid}/reject) — 원본 보존 (F6).
// 지시 25: 거부도 일관된 구조 — 거부 자체는 그래프를 건드리지 않는다.
func (h *Handler) Reject(w http.ResponseWriter, r *http.Request) {
	gid := pathparam.Get(r, "gid")

	if err := h.store.Reject(r.Context(), gid, nil); err != nil {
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
// 지시 25: DB 트랜잭션 안에서 그래프 반영을 수행한다 — 실패하면 롤백되고
// 항목은 pending으로 남아 다시 시도할 수 있다. 핸들러는 502로 변환한다.
// 응답: confidence는 요청한 값. 상태: 없는 gid 404, 이미 판정된 항목 409.
func (h *Handler) Edit(w http.ResponseWriter, r *http.Request) {
	gid := pathparam.Get(r, "gid")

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

	// 지시 25: 그래프 반영 콜백 — graphStores가 nil이면 콜백 없이 DB만 갱신
	var callback func(ctx context.Context) error
	bucketID := bucketFromGID(gid)
	if h.graphStores != nil && bucketID != "" {
		callback = func(cbCtx context.Context) error {
			return h.graphStores.Promote(cbCtx, bucketID, gid, req.ConfidenceTag, req.Confidence)
		}
	}

	tag, conf, err := h.store.EditApprove(r.Context(), gid, req.ConfidenceTag, req.Confidence, req.Note, callback)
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
		// 지시 25: 그래프 반영 실패 — 502 (본문에 내부 경로·명령을 싣지 않는다)
		// 항목은 pending으로 롤백돼 있으므로 다시 시도할 수 있다.
		if callback != nil {
			h.log.Error("노드 신뢰도 갱신 실패 (검수 편집) — 항목은 대기 상태로 유지", err)
			p := problem.New(problem.CodeStoreBusy, http.StatusBadGateway)
			p.Detail = "그래프 반영에 실패했습니다. 항목은 대기 상태로 남아 있습니다."
			problem.Write(w, p)
			return
		}
		h.log.Error("검수 편집 승인 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 위키 자동 재생성 트리거 (지시 12-B) — 편집 승인이 성공한 경우에만
	if h.wikiTrigger != nil && bucketID != "" {
		h.wikiTrigger.Request(bucketID)
	}

	// 지시 28 D-15: 검수 판정 성공 뒤 태그 재계산 요청 — 실패는 로그만 (태그는 파생물).
	if h.tagTrigger != nil {
		h.tagTrigger.Request()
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
