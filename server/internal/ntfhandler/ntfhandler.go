// Package ntfhandler는 알림 엔드포인트를 구현한다.
// 규격: API 명세 §4.9 (알림 6종)
package ntfhandler

import (
	"encoding/json"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/ntfstore"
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
		CreatedAt:    n.CreatedAt.Format("2006-01-02T15:04:05Z07:00"),
	}
	if len(n.TargetParams) > 0 {
		resp.TargetParams = json.RawMessage(n.TargetParams)
	}
	if n.ExpiresAt != nil {
		s := n.ExpiresAt.Format("2006-01-02T15:04:05Z07:00")
		resp.ExpiresAt = &s
	}
	return resp
}

// List는 알림 목록을 반환한다 (GET /notifications).
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	limit := 50
	if l := r.URL.Query().Get("limit"); l != "" {
		if parsed, err := strconv.Atoi(l); err == nil && parsed > 0 {
			limit = parsed
		}
	}

	items, err := h.store.List(r.Context(), limit)
	if err != nil {
		h.log.Error("알림 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	resps := make([]notificationResponse, 0, len(items))
	for i := range items {
		resps = append(resps, toResponse(&items[i]))
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": resps,
		"count": len(resps),
	})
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

// Rebuild는 알림 재구축을 수행한다 (POST /notifications/rebuild).
// 파생물 특성 (R-NTF-3) — 전체 삭제 후 재생성.
// 지시 24 B3·D-6: 재수집 소스가 없으므로 501 문제 응답을 반환한다.
func (h *Handler) Rebuild(w http.ResponseWriter, r *http.Request) {
	err := h.store.Rebuild(r.Context())
	if err != nil {
		if err == ntfstore.ErrNotImplemented {
			p := problem.New(problem.CodeNotImplemented, http.StatusNotImplemented)
			p.Detail = "아직 구현되지 않은 기능입니다."
			problem.Write(w, p)
			return
		}
		h.log.Error("알림 재구축 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	w.WriteHeader(http.StatusAccepted)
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
