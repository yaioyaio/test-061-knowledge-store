// Package hostguard는 요청의 Host·Origin 헤더를 검사해 로컬 서버 접근을 제한한다.
// 지시 62 D-48 — R-AUTH-4 "앱·원격 접근 제약을 서버 측에서도 강제한다".
package hostguard

import (
	"errors"
	"net/http"
	"strings"

	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Middleware는 Host·Origin 검사를 미들웨어로 반환한다.
// 거부 시 403 + 문제 응답(본문에 보낸 값 없음), 로그에 값 없음(길이만).
func Middleware(allowedHosts []string, log Logger) func(http.Handler) http.Handler {
	allowed := normalizeHosts(allowedHosts)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			// Host 검사
			host := r.Host
			if host == "" {
				deny(w, r, log, "빈 Host")
				return
			}
			hostOnly := stripPort(host)
			if !isAllowed(hostOnly, allowed) {
				deny(w, r, log, "허용되지 않은 Host")
				return
			}

			// Origin 검사 (있는 경우만)
			origin := r.Header.Get("Origin")
			if origin != "" {
				if origin == "null" {
					deny(w, r, log, "Origin null")
					return
				}
				originHost := extractHostFromOrigin(origin)
				if originHost == "" {
					deny(w, r, log, "Origin 형식 오류")
					return
				}
				if !isAllowed(originHost, allowed) {
					deny(w, r, log, "허용되지 않은 Origin")
					return
				}
			}

			next.ServeHTTP(w, r)
		})
	}
}

// Logger는 로그 인터페이스다 (기존 로거와 맞춘다).
type Logger interface {
	Warn(msg string)
}

// deny는 403 + 문제 응답을 보낸다 (본문에 보낸 값 없음).
// 지시 63 D-49: 문제 패키지의 표준 형식·코드(host-not-allowed)를 쓴다.
func deny(w http.ResponseWriter, r *http.Request, log Logger, reason string) {
	// 로그: 이유만, 값은 싣지 않는다 (R-AUTH-4 — 호스트·Origin 값 노출 금지).
	log.Warn("호스트 거부: " + reason)

	// 문제 형식 — 본문에 Host·Origin 값 없음.
	problem.Write(w, problem.New(problem.CodeHostNotAllowed, http.StatusForbidden))
}

// normalizeHosts는 허용 목록을 소문자로 정규화한다.
func normalizeHosts(hosts []string) map[string]bool {
	out := make(map[string]bool)
	for _, h := range hosts {
		h = strings.ToLower(strings.TrimSpace(h))
		if h != "" {
			out[h] = true
		}
	}
	return out
}

// stripPort는 호스트에서 포트를 뗀다. [::1]:8080 → [::1], localhost:80 → localhost.
func stripPort(host string) string {
	// IPv6 대괄호 표기.
	if strings.HasPrefix(host, "[") {
		end := strings.Index(host, "]")
		if end > 0 && end+1 < len(host) && host[end+1] == ':' {
			return host[:end+1]
		}
		return host
	}
	// 대괄호 없는 IPv6 — 포트 없음 (호스트에 콜론이 여러 개면 IPv6).
	if strings.Count(host, ":") > 1 {
		return host
	}
	// IPv4·도메인 — 마지막 콜론 뒤가 포트.
	colon := strings.LastIndex(host, ":")
	if colon > 0 {
		return host[:colon]
	}
	return host
}

// isAllowed는 호스트가 허용 목록에 있는지 본다.
func isAllowed(host string, allowed map[string]bool) bool {
	return allowed[strings.ToLower(host)]
}

// extractHostFromOrigin은 Origin 헤더에서 호스트를 뗀다.
// "http://localhost:3000" → "localhost", "https://example.com" → "example.com".
func extractHostFromOrigin(origin string) string {
	lower := strings.ToLower(origin)
	if strings.HasPrefix(lower, "http://") {
		rest := origin[7:]
		return strings.ToLower(stripPort(rest))
	}
	if strings.HasPrefix(lower, "https://") {
		rest := origin[8:]
		return strings.ToLower(stripPort(rest))
	}
	// 스킴이 http·https가 아니면 빈 문자열.
	return ""
}

// ParseAllowedHosts는 환경변수 ALLOWED_HOSTS를 파싱한다.
// 형식: 쉼표로 구분한 호스트 목록 (포트 없이, 대소문자 무시).
// 오류 시 (빈 목록, 오류) — 값은 문구·오류에 싣지 않는다.
func ParseAllowedHosts(value string) ([]string, error) {
	if value == "" {
		return nil, nil
	}
	parts := strings.Split(value, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		// 검증: 스킴·경로·공백·와일드카드 금지.
		if strings.Contains(p, "://") || strings.Contains(p, "/") || strings.Contains(p, "*") || strings.ContainsAny(p, " \t\n") {
			return nil, errBadAllowedHosts
		}
		out = append(out, p)
	}
	return out, nil
}

// errBadAllowedHosts는 ALLOWED_HOSTS 형식 오류다 (값 없음).
var errBadAllowedHosts = errors.New("환경변수 ALLOWED_HOSTS 형식 오류")
