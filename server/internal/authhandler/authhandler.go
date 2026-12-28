// Package authhandler는 인증 엔드포인트 5종을 구현한다.
// 규격: API 명세 §5 — 계정 생성·로그인·로그아웃·비밀번호 변경·현재 세션
// 보안: 보안 가이드 M-3 (쿠키 3속성), M-4 (비밀번호 변경 시 타 세션 만료)
package authhandler

import (
	"encoding/json"
	"net/http"
	"time"

	"github.com/yaioyaio/knowledge-studio/server/internal/apitime"
	"github.com/yaioyaio/knowledge-studio/server/internal/authstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
	"github.com/yaioyaio/knowledge-studio/server/internal/session"
)

// writeJSON은 JSON 응답을 작성한다. Content-Type을 명시적으로 설정한다.
func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// Handler는 인증 라우트를 처리한다.
type Handler struct {
	store           *authstore.Store
	log             *logging.Logger
	idleTimeout     time.Duration
	absoluteTimeout time.Duration
}

// New는 인증 핸들러를 만든다.
func New(store *authstore.Store, log *logging.Logger) *Handler {
	return &Handler{
		store:           store,
		log:             log,
		idleTimeout:     session.IdleTimeout,     // 보안 가이드 M-3: 30분
		absoluteTimeout: session.AbsoluteTimeout, // 24시간
	}
}

// SetupRequest는 계정 생성 요청 본문이다.
type SetupRequest struct {
	Password    string `json:"password"`
	DisplayName string `json:"displayName"`
}

// Setup은 최초 계정 생성을 처리한다 (POST /auth/setup).
// 미설정 상태에서만 성공, 이후 409 (R-AUTH-5).
func (h *Handler) Setup(w http.ResponseWriter, r *http.Request) {
	var req SetupRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	if len(req.Password) < 8 {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "비밀번호는 8자 이상이어야 합니다."
		problem.Write(w, p)
		return
	}

	hash, err := authstore.HashPassword(req.Password)
	if err != nil {
		h.log.Error("비밀번호 해시 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	err = h.store.CreateUser(r.Context(), hash, req.DisplayName)
	if err != nil {
		if err == authstore.ErrUserExists {
			p := problem.New(problem.CodeStoreBusy, http.StatusConflict)
			p.Detail = "계정이 이미 존재합니다."
			problem.Write(w, p)
			return
		}
		h.log.Error("계정 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"displayName": req.DisplayName,
	})
}

// LoginRequest는 로그인 요청 본문이다.
type LoginRequest struct {
	Password string `json:"password"`
}

// Login은 로그인을 처리한다 (POST /auth/login).
// 성공 시 세션 쿠키 설정 (보안 가이드 M-3: HttpOnly·Secure·SameSite=Strict).
func (h *Handler) Login(w http.ResponseWriter, r *http.Request) {
	var req LoginRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	sess, token, err := h.store.Login(r.Context(), req.Password, h.idleTimeout, h.absoluteTimeout)
	if err != nil {
		if err == authstore.ErrInvalidCredentials || err == authstore.ErrUserNotFound {
			p := problem.New(problem.CodeSessionExpired, http.StatusUnauthorized)
			p.Detail = "비밀번호가 올바르지 않습니다."
			problem.Write(w, p)
			return
		}
		h.log.Error("로그인 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 세션 쿠키 설정 — 토큰 원문은 쿠키로만 전달 (보안 가이드 M-3)
	cookie := session.BuildCookie(token, sess.ExpiresAt)
	http.SetCookie(w, cookie)

	writeJSON(w, http.StatusOK, map[string]any{
		"sessionId": sess.ID,
		"expiresAt": apitime.Format(sess.ExpiresAt),
	})
}

// Logout은 로그아웃을 처리한다 (POST /auth/logout).
func (h *Handler) Logout(w http.ResponseWriter, r *http.Request) {
	// 쿠키에서 토큰 추출
	cookie, err := r.Cookie(session.CookieName)
	if err == nil && cookie.Value != "" {
		_ = h.store.DeleteSession(r.Context(), cookie.Value)
	}

	// 쿠키 삭제
	http.SetCookie(w, session.BuildClearedCookie())
	w.WriteHeader(http.StatusNoContent)
}

// SessionResponse는 현재 세션 조회 응답이다.
// ExpiresAt은 포인터 문자열 — 미인증 시 필드가 빠진다(지금 쓰는 표현을 유지,
// 지시 93 (가)). 값이 있으면 명세 2.6절 모양(UTC 초 단위 'Z')이다.
type SessionResponse struct {
	Authenticated bool    `json:"authenticated"`
	SessionID     string  `json:"sessionId,omitempty"`
	ExpiresAt     *string `json:"expiresAt,omitempty"`
}

// CurrentSession은 현재 세션 상태를 반환한다 (GET /auth/session).
func (h *Handler) CurrentSession(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie(session.CookieName)
	if err != nil || cookie.Value == "" {
		writeJSON(w, http.StatusOK, SessionResponse{Authenticated: false})
		return
	}

	sess := h.store.ValidateSession(r.Context(), cookie.Value)
	if sess == nil {
		writeJSON(w, http.StatusOK, SessionResponse{Authenticated: false})
		return
	}

	expiresAt := apitime.Format(sess.ExpiresAt)
	writeJSON(w, http.StatusOK, SessionResponse{
		Authenticated: true,
		SessionID:     sess.ID,
		ExpiresAt:     &expiresAt,
	})
}

// ChangePasswordRequest는 비밀번호 변경 요청 본문이다.
type ChangePasswordRequest struct {
	CurrentPassword string `json:"currentPassword"`
	NewPassword     string `json:"newPassword"`
}

// ChangePassword는 비밀번호를 변경한다 (POST /auth/password).
// 타 세션 전부 만료 (R-AUTH-6, 보안 가이드 M-4).
func (h *Handler) ChangePassword(w http.ResponseWriter, r *http.Request) {
	var req ChangePasswordRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	if len(req.NewPassword) < 8 {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "새 비밀번호는 8자 이상이어야 합니다."
		problem.Write(w, p)
		return
	}

	// 현재 비밀번호 확인
	user, err := h.store.GetUser(r.Context())
	if err != nil {
		problem.Write(w, problem.New(problem.CodeSessionExpired, http.StatusUnauthorized))
		return
	}
	if !authstore.VerifyPassword(req.CurrentPassword, user.PasswordHash) {
		p := problem.New(problem.CodeSessionExpired, http.StatusUnauthorized)
		p.Detail = "현재 비밀번호가 올바르지 않습니다."
		problem.Write(w, p)
		return
	}

	// 새 해시 생성 및 교체 (타 세션 만료는 ChangePassword 내부에서 처리)
	hash, err := authstore.HashPassword(req.NewPassword)
	if err != nil {
		h.log.Error("비밀번호 해시 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	if err := h.store.ChangePassword(r.Context(), hash); err != nil {
		h.log.Error("비밀번호 변경 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 현재 세션도 만료됐으므로 쿠키 삭제
	http.SetCookie(w, session.BuildClearedCookie())
	w.WriteHeader(http.StatusNoContent)
}
