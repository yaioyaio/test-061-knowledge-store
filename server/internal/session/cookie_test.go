package session

import (
	"net/http"
	"testing"
	"time"
)

// TestCookieOptionsMatchSecurityGuide는 쿠키 상수가 보안 가이드 M-3와 일치하는지 검증한다.
func TestCookieOptionsMatchSecurityGuide(t *testing.T) {
	if !CookieOptions.HttpOnly {
		t.Error("HttpOnly=false — 보안 가이드 M-3 위반")
	}
	if !CookieOptions.Secure {
		t.Error("Secure=false — 보안 가이드 M-3 위반")
	}
	if CookieOptions.SameSite != http.SameSiteStrictMode {
		t.Errorf("SameSite=%v, 기대 Strict — 보안 가이드 M-3 위반", CookieOptions.SameSite)
	}
	if CookieOptions.MaxAge != int(AbsoluteTimeout.Seconds()) {
		t.Errorf("MaxAge=%d, 기대 %d — 절대 만료(24시간)와 불일치", CookieOptions.MaxAge, int(AbsoluteTimeout.Seconds()))
	}
}

// TestIdleTimeoutIs30Minutes는 만료 시간이 문서 값(30분)인지 검증한다.
func TestIdleTimeoutIs30Minutes(t *testing.T) {
	if IdleTimeout != 30*time.Minute {
		t.Errorf("IdleTimeout=%v, 기대 30분", IdleTimeout)
	}
}

// TestBuildCookieSetsAllAttributes는 생성된 쿠키가 전 속성을 갖췄는지 검증한다.
func TestBuildCookieSetsAllAttributes(t *testing.T) {
	expires := time.Now().Add(IdleTimeout)
	c := BuildCookie("test-token", expires)

	if c.Name != CookieName {
		t.Errorf("이름=%q", c.Name)
	}
	if c.Value != "test-token" {
		t.Errorf("값=%q", c.Value)
	}
	if !c.HttpOnly || !c.Secure {
		t.Error("HttpOnly/Secure 누락")
	}
	if c.SameSite != http.SameSiteStrictMode {
		t.Errorf("SameSite=%v", c.SameSite)
	}
	if c.MaxAge != int(AbsoluteTimeout.Seconds()) {
		t.Errorf("MaxAge=%d", c.MaxAge)
	}
}

// TestCookieMaxAgeLongerThanIdleIsAbsolute는 쿠키 MaxAge가 미활동 한도(IdleTimeout)보다
// 길고 절대 만료(AbsoluteTimeout)와 같은지 검증한다 (지시 203 — 미활동 만료는 서버가 판정).
func TestCookieMaxAgeLongerThanIdleIsAbsolute(t *testing.T) {
	if CookieOptions.MaxAge <= int(IdleTimeout.Seconds()) {
		t.Errorf("MaxAge=%d, 미활동 한도 %d초 이하 — 절대 만료에 맞춰야 함", CookieOptions.MaxAge, int(IdleTimeout.Seconds()))
	}
	if CookieOptions.MaxAge != int(AbsoluteTimeout.Seconds()) {
		t.Errorf("MaxAge=%d, 기대 절대 만료 %d초", CookieOptions.MaxAge, int(AbsoluteTimeout.Seconds()))
	}
}

// TestBuildClearedCookieRemovesSession은 삭제 쿠키가 즉시 만료시키는지 검증한다.
func TestBuildClearedCookieRemovesSession(t *testing.T) {
	c := BuildClearedCookie()
	if c.MaxAge != 0 {
		t.Errorf("MaxAge=%d, 기대 0", c.MaxAge)
	}
	if !c.Expires.Before(time.Now()) {
		t.Error("Expires가 과거가 아님 — 브라우저 삭제 미보장")
	}
}
