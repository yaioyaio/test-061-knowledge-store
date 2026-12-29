// Package ntfhandler는 알림 엔드포인트를 구현한다.
// 규격: API 명세 §4.9 (알림 6종)
package ntfhandler

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/yaioyaio/knowledge-studio/server/internal/apitime"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/ntfstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Handler는 알림 라우트를 처리한다.
type Handler struct {
	store *ntfstore.Store
	log   *logging.Logger
}

// New는 알림 핸들러를 만든다.
func New(store *ntfstore.Store, log *logging.Logger) *Handler {
	return &Handler{store: store, log: log}
}

// notificationResponse는 알림 응답이다 (명세 §4.9: severity·targetParams·expiresAt).
type notificationResponse struct {
	ID           string          `json:"id"`
	Severity     string          `json:"severity"`
	Title        string          `json:"title"`
	Body         *string         `json:"body,omitempty"`
	TargetScreen *string         `json:"targetScreen,omitempty"`
	TargetParams json.RawMessage `json:"targetParams,omitempty"`
	Read         bool            `json:"read"`
	CreatedAt    string          `json:"createdAt"`
	ExpiresAt    *string         `json:"expiresAt,omitempty"`
}

func toResponse(n *ntfstore.Notification) notificationResponse {
	resp := notificationResponse{
		ID:           n.ID,
		Severity:     n.Level, // 스토어가 이미 DB→API 표기로 변환 (R-NTF-2)
		Title:        n.Title,
		Body:         n.Body,
		TargetScreen: n.TargetScreen,
		Read:         n.ReadAt != nil,
		CreatedAt:    apitime.Format(n.CreatedAt),
	}
	if len(n.TargetParams) > 0 {
		resp.TargetParams = json.RawMessage(n.TargetParams)
	}
	if n.ExpiresAt != nil {
		s := apitime.Format(*n.ExpiresAt)
		resp.ExpiresAt = &s
	}
	return resp
}

// List는 알림 목록을 반환한다 (GET /notifications).
// List는 알림 목록을 반환한다 (GET /notifications).
//
// 쪽 나누기는 커서 기반이다 (명세 2.3절, 지시 96 D-82 (가)). 기존 키(items,
// count)는 그대로 두고 nextCursor·hasMore을 덧붙인다. count의 뜻은 예전과
// 같게 이 쪽의 건수다.
//
// limit 없으면 50, 정수가 아니거나 1 미만이면 400, 200 초과는 200으로 낮춘다.
// cursor를 해석할 수 없으면 400이다.
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	limit, err := pagination.ParseLimit(r)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}

	items, next, hasMore, err := h.store.ListPaged(r.Context(), limit, r.URL.Query().Get("cursor"))
	if err != nil {
		if errors.Is(err, pagination.ErrBadCursor) {
			h.writeBadRequest(w, r, err)
			return
		}
		h.log.Error("알림 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	resps := make([]notificationResponse, 0, len(items))
	for i := range items {
		resps = append(resps, toResponse(&items[i]))
	}

	body := map[string]any{
		"items":      resps,
		"count":      len(resps),
		"nextCursor": pagination.NilIfEmpty(next),
		"hasMore":    hasMore,
	}
	_ = json.NewEncoder(w).Encode(body)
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

// UnreadCount는 미읽음 수를 반환한다 (GET /notifications/unread-count).
func (h *Handler) UnreadCount(w http.ResponseWriter, r *http.Request) {
	count, err := h.store.UnreadCount(r.Context())
	if err != nil {
		h.log.Error("미읽음 수 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"count": count})
}

// MarkRead는 읽음 처리한다 (POST /notifications/{id}/read).
// 멱등 — 이미 읽었거나 없어도 204.
func (h *Handler) MarkRead(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")

	if err := h.store.MarkRead(r.Context(), id); err != nil {
		h.log.Error("읽음 처리 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// MarkAllRead는 전체 읽음 처리한다 (POST /notifications/read-all).
func (h *Handler) MarkAllRead(w http.ResponseWriter, r *http.Request) {
	count, err := h.store.MarkAllRead(r.Context())
	if err != nil {
		h.log.Error("전체 읽음 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"markedRead": count})
}

// Rebuild는 알림 재구축을 수행한다 (POST /notifications/rebuild — 지시 31 D-20).
// 원천 테이블(인제스트 잡·백업)을 훑어 지시 26의 이벤트 키로 다시 발행한다 (멱등).
// 검수 큐 임계·복원 완료 알림은 원천 기록이 없으므로 재구축 대상이 아니다.
// 단일 사용자·소량 데이터라 동기 처리다 — 명세는 200 {scanned, created, skipped}.
func (h *Handler) Rebuild(w http.ResponseWriter, r *http.Request) {
	res, err := h.store.Rebuild(r.Context())
	if err != nil {
		h.log.Error("알림 재구축 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{
		"scanned": res.Scanned,
		"created": res.Created,
		"skipped": res.Skipped,
	})
}

// Purge는 보관 기간 경과분을 정리한다 (DELETE /notifications/purge).
func (h *Handler) Purge(w http.ResponseWriter, r *http.Request) {
	count, err := h.store.PurgeExpired(r.Context())
	if err != nil {
		h.log.Error("알림 정리 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"purged": count})
}
