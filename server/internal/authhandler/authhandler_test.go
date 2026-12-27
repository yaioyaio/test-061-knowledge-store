// Package authhandler는 인증 핸들러 테스트.
// 단위 테스트는 스토어 없이 동작하는 부분(요청 검증)만 다룬다.
// 통합 테스트(실제 DB)는 별도 파일에서 빌드 태그로 분리한다.
package authhandler

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// TestSetupRejectsShortPassword는 8자 미만 비밀번호 거절을 검증한다.
func TestSetupRejectsShortPassword(t *testing.T) {
	// 스토어 없이도 요청 검증은 동작 — but New에는 store가 필요.
	// 여기서는 핸들러 구조체 직접 생성으로 테스트.
	h := &Handler{}

	body, _ := json.Marshal(SetupRequest{Password: "short", DisplayName: "테스트"})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/setup", bytes.NewReader(body))
	rec := httptest.NewRecorder()

	h.Setup(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("상태 = %d, 기대 400", rec.Code)
	}
}

// TestSetupRejectsInvalidJSON은 잘못된 JSON 거절을 검증한다.
func TestSetupRejectsInvalidJSON(t *testing.T) {
	h := &Handler{}

	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/setup", bytes.NewReader([]byte("not json")))
	rec := httptest.NewRecorder()

	h.Setup(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("상태 = %d, 기대 400", rec.Code)
	}
}

// TestChangePasswordRejectsShortNewPassword는 새 비밀번호 8자 미만 거절을 검증한다.
func TestChangePasswordRejectsShortNewPassword(t *testing.T) {
	h := &Handler{}

	body, _ := json.Marshal(ChangePasswordRequest{
		CurrentPassword: "valid-current",
		NewPassword:     "short",
	})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/password", bytes.NewReader(body))
	rec := httptest.NewRecorder()

	h.ChangePassword(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("상태 = %d, 기대 400", rec.Code)
	}
}

// TestCurrentSessionWithoutCookie는 쿠키 없이 미인증 응답을 검증한다.
func TestCurrentSessionWithoutCookie(t *testing.T) {
	h := &Handler{}

	req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/session", nil)
	rec := httptest.NewRecorder()

	h.CurrentSession(rec, req)

	if rec.Code != http.StatusOK {
		t.Errorf("상태 = %d, 기대 200 (미인증은 에러가 아닌 응답)", rec.Code)
	}

	var resp SessionResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Authenticated {
		t.Error("쿠키 없는데 인증됨")
	}
}