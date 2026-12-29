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
	"github.com/yaioyaio/knowledge-studio/server/internal/loginbackoff"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
	"github.com/yaioyaio/knowledge-studio/server/internal/session"
	"strconv"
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
	// 대조 함수 자리 — 운영에서는 저장소의 Login 이 들어간다 (테스트는 잠금 규칙만 본다).
	loginFn loginFunc
	// 지시 100 D-86 — 로그인 연속 실패 잠금 세는 곳이다 (명세 §5.11).
	// 핸들러마다 하나다 — 테스트가 조립을 새로 만들면 잠금 상태도 새로 시작한다
	// (테스트 사이로 상태가 새지 않게 하려는 목적).
	// 운영에서는 전역 하나다: 단일 사용자 전제(명세 §1.3)이고 주소별로 나누지 않는다.
	backoff *loginbackoff.Counter
}

// New는 인증 핸들러를 만든다.
func New(store *authstore.Store, log *logging.Logger) *Handler {
	return &Handler{
		store:           store,
		log:             log,
		idleTimeout:     session.IdleTimeout,     // 보안 가이드 M-3: 30분
		absoluteTimeout: session.AbsoluteTimeout, // 24시간
		backoff:         loginbackoff.New(nil),   // 실제 시계
	}
}

// NewWithClock는 잠금 시계를 주입받아 인증 핸들러를 만든다 (지시 100 D-86).
//
// 테스트 전용이다: 잠금 해제를 실제 60초를 기다리지가 않게 한다. 운영 조립은
// New 를 쓴다(실제 시계) — 시계를 바꿀 이유가 없고, 바꾸는 경로가 있으면
// 잠금이 마음대로 풀리거나 안 풀리는 코드가 생기므로 런타임에 주입받지 않는다.
func NewWithClock(store *authstore.Store, log *logging.Logger, clock loginbackoff.Clock) *Handler {
	h := New(store, log)
	h.backoff = loginbackoff.New(clock)
	return h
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

// loginFunc은 비밀번호 대조와 세션 생성을 담당하는 함수 모양이다.
//
// 핸들러가 이 필드를 거치는 이유는 단위 테스트가 잠금 규칙만 보려고다:
// 실제 계정을 만들고 세션 행을 쌓지 않고도 '몇 번째 실패에서 429가 나오는지'
// 확인할 수 있어야 한다. 운영 조립에서는 저장소의 Login 이 그대로 들어간다 —
// 대조 로직을 감싸거나 바꾸지 않는다.
type loginFunc func(r *http.Request, password string) (*authstore.Session, string, error)

// login은 대조 함수를 고른다. 로그인 함수가 없으면(부분 초기화된 핸들러) 저장소를 쓴다.
func (h *Handler) login(r *http.Request, password string) (*authstore.Session, string, error) {
	if h.loginFn != nil {
		return h.loginFn(r, password)
	}
	return h.store.Login(r.Context(), password, h.idleTimeout, h.absoluteTimeout)
}

// Login은 로그인을 처리한다 (POST /auth/login).
// 성공 시 세션 쿠키 설정 (보안 가이드 M-3: HttpOnly·Secure·SameSite=Strict).
// 연속 실패 잠금은 명세 §5.11 — 잠긴 동안에는 비밀번호를 검사하지 않는다.
func (h *Handler) Login(w http.ResponseWriter, r *http.Request) {
	var req LoginRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 지시 100 D-86 — 비밀번호를 대조하기 '전에' 잠금을 본다.
	// 잠겨 있으면 비밀번호를 검사하지 않고 429 로 답한다(연결을 붙잡지 않는다).
	// backoff가 nil인 핸들러(단위 테스트가 부분 초기화한 경우)는 건드리지 않는다.
	if h.backoff != nil {
		if out := h.backoff.BeforePassword(); out.Locked {
			h.writeLocked(w, out.RetryAfterSeconds)
			return
		}
	}

	sess, token, err := h.login(r, req.Password)
	if err != nil {
		if err == authstore.ErrInvalidCredentials || err == authstore.ErrUserNotFound {
			// 지시 100 D-86 — 실패를 세고 필요하면 잠근다.
			// 본문은 기존과 같다: 계정 존재 여부가 드러나지 않는 한 문장(보안 가이드 §4.1).
			if h.backoff != nil {
				out := h.backoff.RecordFailure()
				// 로그에 싣는 것은 연속 실패 수와 잠금 초뿐이다 (명세 §5.11).
				h.log.WarnLoginFailure("로그인 실패", out.Failures, out.LockSeconds)
			}
			p := problem.New(problem.CodeSessionExpired, http.StatusUnauthorized)
			p.Detail = "비밀번호가 올바르지 않습니다."
			problem.Write(w, p)
			return
		}
		h.log.Error("로그인 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 성공 — 연속 실패 수를 0으로 되돌린다 (명세 §5.11).
	if h.backoff != nil {
		h.backoff.RecordSuccess()
	}

	// 세션 쿠키 설정 — 토큰 원문은 쿠키로만 전달 (보안 가이드 M-3)
	cookie := session.BuildCookie(token, sess.ExpiresAt)
	http.SetCookie(w, cookie)

	writeJSON(w, http.StatusOK, map[string]any{
		"sessionId": sess.ID,
		"expiresAt": apitime.Format(sess.ExpiresAt),
	})
}

// writeLocked는 잠금 중 응답을 보낸다 — 429 + Retry-After (지시 100 D-86).
//
// 본문은 일반 401과 같은 문제 형식을 쓰되 계정이 존재하는지 드러내지 않는다.
// Retry-After 는 남은 초(올림, 최소 1)다 — 코딩 규칙 §1.5 의 로그 값 금지와
// 별개로 이 헤더는 클라이언트가 보내라는 값이므로 싣는다.
func (h *Handler) writeLocked(w http.ResponseWriter, retryAfter int) {
	if retryAfter < 1 {
		retryAfter = 1
	}
	w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
	p := problem.New(problem.CodeRateLimited, http.StatusTooManyRequests)
	p.Detail = "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요."
	problem.Write(w, p)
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
//
// SetupRequired는 지시 125 D-111: 계정(app_user)이 하나도 없으면 true다.
// 로그인 여부와 무관하게 항상 실리는 필수 칸이다 — 웹이 '계정이 아직 없다'를
// 알 수 있어야 계정 설정 화면으로 보낸다. 그 전에는 로그인 화면에서 계정을
// 만들 길이가 없어 사용자가 주소창에 경로를 직접 쳐야 했다.
// 새로 드러나는 정보가 아니다: 계정 유무는 POST /auth/setup 의 409 로 누구나
// 이미 알 수 있고(서버형 단일 사용자·127.0.0.1 바인딩 제품), 이 연산은 이미
// 공개 연산이다.
type SessionResponse struct {
	Authenticated bool    `json:"authenticated"`
	SetupRequired bool    `json:"setupRequired"`
	SessionID     string  `json:"sessionId,omitempty"`
	ExpiresAt     *string `json:"expiresAt,omitempty"`
}

// CurrentSession은 현재 세션 상태를 반환한다 (GET /auth/session).
func (h *Handler) CurrentSession(w http.ResponseWriter, r *http.Request) {
	// 계정 유무는 로그인 여부와 상관없이 항상 답한다 (지시 125 결정 1).
	setupRequired := h.setupRequired(r)

	cookie, err := r.Cookie(session.CookieName)
	if err != nil || cookie.Value == "" {
		writeJSON(w, http.StatusOK, SessionResponse{
			Authenticated: false,
			SetupRequired: setupRequired,
		})
		return
	}

	sess := h.store.ValidateSession(r.Context(), cookie.Value)
	if sess == nil {
		writeJSON(w, http.StatusOK, SessionResponse{
			Authenticated: false,
			SetupRequired: setupRequired,
		})
		return
	}

	expiresAt := apitime.Format(sess.ExpiresAt)
	writeJSON(w, http.StatusOK, SessionResponse{
		Authenticated: true,
		SetupRequired: setupRequired,
		SessionID:     sess.ID,
		ExpiresAt:     &expiresAt,
	})
}

// setupRequired는 계정이 하나도 없는지 본다 (지시 125 결정 1).
//
// 조회가 실패하면 500을 내지 않고 false로 답하고 warn 로그를 남긴다 —
// 계정이 있는 것으로 간주하면 로그인 화면이 죽지 않는다(설정으로 보내지
// 않아도 로그인은 쓸 수 있다). 로그에는 접속 정보·예외 세부 정보를 싣지
// 않는다. 부분 초기화된 핸들러(스토어 nil)도 같은 답을 낸다.
func (h *Handler) setupRequired(r *http.Request) bool {
	if h.store == nil {
		return false
	}
	has, err := h.store.HasUser(r.Context())
	if err != nil {
		if h.log != nil {
			h.log.Warn("계정 유무 조회 실패 — 계정 있는 것으로 보고한다")
		}
		return false
	}
	return !has
}

// ChangePasswordRequest는 비밀번호 변경 요청 본문이다.
type ChangePasswordRequest struct {
	CurrentPassword string `json:"currentPassword"`
	NewPassword     string `json:"newPassword"`
}

// ChangePassword는 비밀번호를 변경한다 (POST /auth/password).
// 모든 세션(바꾼 쪽 포함)이 만료된다 (R-AUTH-6, 보안 가이드 M-4 — 더 엄격한 쪽,
// 지시 111 D-97 6번: 화면은 다시 로그인하면 된다).
//
// 유효한 세션이 없으면 비밀번호를 대조하기 전에 401 이다 (지시 111 D-97 4번) —
// 이 경로는 미들웨어 공개 경로에서 빼졌다. 세션 없이도 대조하면 로그인 방어
// (지시 100)을 돌아서 비밀번호를 무제한으로 대입할 수 있는 길이 된다.
// 현재 비밀번호 대조 실패는 로그인과 같은 연속 실패 계수기에 넣어 잠금 중이면
// 429 + Retry-After 를 낸다 (명세 §5.11).
func (h *Handler) ChangePassword(w http.ResponseWriter, r *http.Request) {
	// 세션 확인 — 대조 전에 본다 (지시 111 D-97 4번).
	cookie, err := r.Cookie(session.CookieName)
	if err != nil || cookie.Value == "" || h.store.ValidateSession(r.Context(), cookie.Value) == nil {
		problem.Write(w, problem.New(problem.CodeSessionExpired, http.StatusUnauthorized))
		return
	}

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

	// 잠금 중이면 대조하지 않는다 (지시 100 D-86 — 로그인과 같은 문).
	if h.backoff != nil {
		if out := h.backoff.BeforePassword(); out.Locked {
			h.writeLocked(w, out.RetryAfterSeconds)
			return
		}
	}

	// 현재 비밀번호 확인
	user, err := h.store.GetUser(r.Context())
	if err != nil {
		problem.Write(w, problem.New(problem.CodeSessionExpired, http.StatusUnauthorized))
		return
	}
	if !authstore.VerifyPassword(req.CurrentPassword, user.PasswordHash) {
		// 대조 실패를 계수기에 넣는다 (지시 111 D-97 4번).
		if h.backoff != nil {
			h.backoff.RecordFailure()
		}
		p := problem.New(problem.CodeSessionExpired, http.StatusUnauthorized)
		p.Detail = "현재 비밀번호가 올바르지 않습니다."
		problem.Write(w, p)
		return
	}

	// 새 해시 생성 및 교체 (세션 전부 만료는 ChangePassword 내부에서 처리)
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

	// 모든 세션이 만료됐으므로 쿠키 삭제
	http.SetCookie(w, session.BuildClearedCookie())
	w.WriteHeader(http.StatusNoContent)
}
