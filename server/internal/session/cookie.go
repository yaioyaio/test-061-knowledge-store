// Package session은 세션 쿠키 규격 상수와 쿠키 생성을 담당한다.
// 규격: 보안 가이드 M-3 — HttpOnly·Secure·SameSite=Strict, 미활동 30분 만료.
// 코딩 규칙 §1.2: "3속성+만료 값이 코드 상수로 고정돼야 보안 가이드 체크리스트 통과".
// 쿠키 수명(Max-Age)은 절대 만료에 맞춘다. 미활동 만료는 서버(ValidateSession)가 판정한다 (지시 203).
package session

import (
	"net/http"
	"time"
)

const (
	// CookieName은 세션 쿠키 이름이다.
	CookieName = "studio_session"

	// IdleTimeout은 미활동 만료 시간이다 (보안 가이드 M-3, R-AUTH-2).
	IdleTimeout = 30 * time.Minute

	// AbsoluteTimeout은 세션 최대 수명이다 — 미활동과 별개로 강제 만료.
	// R-AUTH-2의 "최대 수명" 요건. 24시간.
	AbsoluteTimeout = 24 * time.Hour
)

// CookieOptions는 쿠키 설정 상수 모음이다.
// 보안 가이드 M-3의 3속성을 코드 상수로 고정한다 — 핸들러가 임의로 바꾸지 못하게.
var CookieOptions = CookieOptionSet{
	HttpOnly: true,
	Secure:   true,
	SameSite: http.SameSiteStrictMode,
	Path:     "/",
	MaxAge:   int(AbsoluteTimeout.Seconds()),
}

// CookieOptionSet은 쿠키 속성 집합이다.
type CookieOptionSet struct {
	HttpOnly bool
	Secure   bool
	SameSite http.SameSite
	Path     string
	MaxAge   int
}

// BuildCookie는 세션 토큰을 담아 쿠키 헤더를 만든다.
// 토큰 원문은 쿠키로만 전달되고 저장하지 않는다 (보안 가이드: 토큰 해시만 app_session 보관).
func BuildCookie(token string, expiresAt time.Time) *http.Cookie {
	return &http.Cookie{
		Name:     CookieName,
		Value:    token,
		Path:     CookieOptions.Path,
		MaxAge:   CookieOptions.MaxAge,
		Expires:  expiresAt,
		HttpOnly: CookieOptions.HttpOnly,
		Secure:   CookieOptions.Secure,
		SameSite: CookieOptions.SameSite,
	}
}

// BuildClearedCookie는 세션 쿠키를 삭제하는 쿠키를 만든다 (로그아웃).
// MaxAge 0 + 만료 시각 과거로 브라우저 즉시 삭제 강제.
func BuildClearedCookie() *http.Cookie {
	return &http.Cookie{
		Name:     CookieName,
		Value:    "",
		Path:     CookieOptions.Path,
		MaxAge:   0,
		Expires:  time.Unix(0, 0),
		HttpOnly: CookieOptions.HttpOnly,
		Secure:   CookieOptions.Secure,
		SameSite: CookieOptions.SameSite,
	}
}
