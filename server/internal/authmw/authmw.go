// Package authmw는 세션 인증 미들웨어를 제공한다.
// 규격: 보안 가이드 — API 명세 §5 인증 세션 필요 엔드포인트는 세션 검증 후 통과.
// 공개 경로: 헬스체크, 인증 라우트(단 비밀번호 변경 제외 — 지시 111 D-97), 정적 리소스만 허용.
package authmw

import (
	"net/http"
	"strings"

	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
	"github.com/yaioyaio/knowledge-studio/server/internal/session"
)

// SessionValidator는 세션 토큰 검증 인터페이스다.
// 구현체: authstore.Store의 ValidateToken (컨텍스트 + 토큰).
type SessionValidator interface {
	// ValidateToken은 토큰이 유효하면 세션 ID를, 아니면 빈 문자열을 반환한다.
	ValidateSessionToken(r *http.Request, token string) string
}

// New는 인증 미들웨어를 만든다.
// 공개 경로는 아래 목록으로 고정한다 — 확장 시 API 명세를 먼저 개정한다.
func New(validator SessionValidator) func(next http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if isPublic(r) {
				next.ServeHTTP(w, r)
				return
			}

			cookie, err := r.Cookie(session.CookieName)
			if err != nil || cookie.Value == "" {
				writeUnauthorized(w)
				return
			}

			token := validator.ValidateSessionToken(r, cookie.Value)
			if token == "" {
				writeUnauthorized(w)
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}

// isPublic은 인증 없이 통과할 경로인지 판정한다.
// 목록: /healthz, 인증 라우트 4종(비밀번호 변경 제외 — 지시 111 D-97),
// OpenAPI 문서는 세션 필요 (§6.2)이므로 공개 아님.
func isPublic(r *http.Request) bool {
	path := r.URL.Path

	// 헬스체크
	if path == "/healthz" {
		return true
	}

	// 인증 라우트 자체 (부트스트랩 — 로그인 전에도 접근 가능해야 함).
	// 단 POST /auth/password 는 예외다 (지시 111 D-97 4번) — 유효한 세션이
	// 있어야 하는 기능이고, 핸들러가 세션 확인 후 대조한다. 여기서 보호해도
	// 핸들러의 확인과 같은 결론이라 미들웨어가 먼저 401 을 낸다 (더 일찍 자른다).
	if path == "/api/v1/auth/password" {
		return false
	}
	if strings.HasPrefix(path, "/api/v1/auth/") {
		return true
	}

	return false
}

// writeUnauthorized는 401 Problem을 쓴다.
func writeUnauthorized(w http.ResponseWriter) {
	p := problem.New(problem.CodeSessionExpired, http.StatusUnauthorized)
	p.Detail = "세션이 없거나 만료되었습니다."
	problem.Write(w, p)
}
