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
	if CookieOptions.MaxAge != int(IdleTimeout.Seconds()) {
		t.Errorf("MaxAge=%d, 기대 %d — 미활동 30분과 불일치", CookieOptions.MaxAge, int(IdleTimeout.Seconds()))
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
	if c.MaxAge != int(IdleTimeout.Seconds()) {
		t.Errorf("MaxAge=%d", c.MaxAge)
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
