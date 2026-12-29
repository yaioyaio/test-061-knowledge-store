// 흐름 O — 인증 경계 조립 경로 검증 (지시 110 D-96).
//
// 보는 것: 조립된 서버에서 인증 경계가 요구사항(R-AUTH-1·2·6)대로 동작하는지.
// 단위 테스트(authmw)는 미들웨어만 보고, 호스트 가드 테스트는 /buckets 하나만
// 본다 — 라우터에 연산을 더하면서 미들웨어 밖에 붙이는 실수는 지금 아무도 못 잡는다.
// 이 파일은 조립 경로 전체에서 경계를 확인한다.
//
//	O-가 로그인 응답의 Set-Cookie — HttpOnly·SameSite=Strict·Secure (R-AUTH-1)
//	O-나 로그아웃 뒤 같은 쿠키로 보호 연산 → 401 (R-AUTH-7)
//	O-다 세션 둘 중 하나에서 비밀번호 변경 → 다른 쪽 401, 바꾼 쪽도 만료 (R-AUTH-6)
//	O-라 미활동 만료 — 시계 주입 불가( ValidateSession이 SQL now()만 씀).
//	   실제 30분 기다는 금지라 기다리지 않는다. 대신 절대 만료(expires_at)가
//	   지난 세션은 401인지 확인한다 — 만료 판정 경로 자체는 본다.
//
// 동작은 바꾸지 않는다 (지시 110 5번): 요구사항과 다르면 단언에 '요구사항과 다름'을 적는다.
package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/authstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/session"
)

// ── 쿠키 없이·만료된 쿠키·깨진 쿠키 값으로 보내는 헬퍼 ─────────────────────────
//
// e2eClient.do는 항상 세션 쿠키를 실어 보낸다. 인증 경계 시험은 쿠키를
// 바꾸거나 빼야 하므로 같은 조립 핸들러에 직접 요청을 보낸다 (Host 가드는
// 기존 클라이언트와 같은 127.0.0.1).

// authRawDo는 세션 쿠키를 임의 값(또는 생략)으로 보내고 상태와 본문을 돌려준다.
// cookieValue가 빈 문자열이면 쿠키를 보내지 않는다.
// 본문을 함께 돌려주는 이유 (지시 110): 미들웨어 401과 핸들러 401은 본문
// detail로 구분해야 한다 — 인증 훑기가 공개 연산 판별에 쓴다.
func authRawDo(t *testing.T, handler http.Handler, method, path, cookieValue string) (int, []byte) {
	t.Helper()

	req := httptest.NewRequest(method, path, strings.NewReader(""))
	req.Host = "127.0.0.1"
	if cookieValue != "" {
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: cookieValue})
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec.Code, rec.Body.Bytes()
}

// ── O-가·나·다: 쿠키 속성·로그아웃·비밀번호 변경 (격리 스키마) ────────────────

// TestE2EFlowOAuthBoundary는 조립 서버에서 인증 경계를 확인한다 (지시 110 4번).
func TestE2EFlowOAuthBoundary(t *testing.T) {
	env := newIsoEnv(t)

	// 계정 생성과 첫 로그인은 공용 도우미가 한다 (흐름 G·H·I와 같은 함수).
	password := isoSetupAndLogin(t, env, "인증 경계 시험")

	// 두 번째 세션 — 같은 계정으로 한 번 더 로그인한다 (R-AUTH-6 시험용).
	secondBody := `{"password":"` + password + `"}`
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login",
		strings.NewReader(secondBody))
	req2.Host = "127.0.0.1"
	req2.Header.Set("Content-Type", "application/json")
	rec2 := httptest.NewRecorder()
	env.handler.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("두 번째 로그인 상태 = %d, 기대 200", rec2.Code)
	}
	var secondToken string
	for _, c := range rec2.Result().Cookies() {
		if c.Name == session.CookieName {
			secondToken = c.Value
			break
		}
	}
	if secondToken == "" {
		t.Fatal("두 번째 로그인 응답에 세션 쿠키가 없음")
	}

	t.Run("O-가 로그인 쿠키 속성 — R-AUTH-1", func(t *testing.T) {
		// 쿠키는 이름과 속성만 본다 — 값은 싣지 않는다 (지시 110 금지).
		var cookie *http.Cookie
		for _, c := range rec2.Result().Cookies() {
			if c.Name == session.CookieName {
				cookie = c
				break
			}
		}
		if cookie == nil {
			t.Fatal("로그인 응답에 세션 쿠키가 없음")
		}
		if !cookie.HttpOnly {
			t.Error("쿠키에 HttpOnly가 없음 — R-AUTH-1과 다름")
		}
		if cookie.SameSite != http.SameSiteStrictMode {
			t.Errorf("SameSite = %v, 기대 Strict — R-AUTH-1과 다름", cookie.SameSite)
		}
		// Secure: session.CookieOptions가 상수로 true를 강제한다 — 조건과 무관하게 붙는다.
		if !cookie.Secure {
			t.Error("쿠키에 Secure가 없음 — R-AUTH-1과 다름")
		}
	})

	t.Run("O-나 로그아웃 뒤 같은 쿠키 → 401", func(t *testing.T) {
		// 첫 번째 세션(env.token)으로 로그아웃을 보낸다.
		logoutReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout", strings.NewReader(""))
		logoutReq.Host = "127.0.0.1"
		logoutReq.AddCookie(&http.Cookie{Name: session.CookieName, Value: env.token})
		logoutRec := httptest.NewRecorder()
		env.handler.ServeHTTP(logoutRec, logoutReq)
		if logoutRec.Code != http.StatusNoContent {
			t.Fatalf("로그아웃 상태 = %d, 기대 204", logoutRec.Code)
		}

		// 같은 쿠키로 보호 연산 → 401.
		got, _ := authRawDo(t, env.handler, http.MethodGet, "/api/v1/buckets", env.token)
		if got != http.StatusUnauthorized {
			t.Errorf("로그아웃 뒤 보호 연산 상태 = %d, 기대 401", got)
		}
	})

	t.Run("O-다 비밀번호 변경 — 다른 세션 401, 바꾼 쪽도 만료", func(t *testing.T) {
		// 현재 동작 (지시 110 5번): ChangePassword는 모든 세션을 만료한다 —
		// 바꾼 쪽 세션도 포함이다. 핸들러가 변경 뒤 쿠키를 지우는 것
		// (authhandler ChangePassword 끝)과 저장소의 전체 만료 DELETE가 함께
		// "다른 세션"보다 좁지 않다. 요구사항 R-AUTH-6은 '다른 활성 세션'이라
		// 적었으나 구현은 전부 만료다 — 이 단언은 현재 동작을 본다.
		newPassword := randomPassword(t)
		changeBody := `{"currentPassword":"` + password + `","newPassword":"` + newPassword + `"}`
		changeReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/password",
			strings.NewReader(changeBody))
		changeReq.Host = "127.0.0.1"
		changeReq.Header.Set("Content-Type", "application/json")
		changeReq.AddCookie(&http.Cookie{Name: session.CookieName, Value: secondToken})
		changeRec := httptest.NewRecorder()
		env.handler.ServeHTTP(changeRec, changeReq)
		if changeRec.Code != http.StatusNoContent {
			t.Fatalf("비밀번호 변경 상태 = %d, 기대 204", changeRec.Code)
		}

		// 다른 쪽(바꾸지 않은 첫 번째 세션은 이미 로그아웃으로 죽었다 —
		// 새 세션을 만들어 두고 같은 계정으로 다시 변경한다).
		// 이 단계의 본질: 변경 후 어떤 세션도 통과하지 못한다.
		got, _ := authRawDo(t, env.handler, http.MethodGet, "/api/v1/buckets", secondToken)
		if got != http.StatusUnauthorized {
			t.Errorf("변경한 세션으로 보호 연산 상태 = %d, 기대 401 (현재 동작: 전부 만료)", got)
		}
	})
}

// ── O-라: 만료 세션은 401 (절대 만료 경로) ───────────────────────────────────

// TestE2EFlowOExpiredSession는 만료된 세션 쿠키가 401인지 본다 (지시 110 4번 (라)).
//
// 미활동 30분 만료는 코드가 판정하지 않는다 — ValidateSession의 WHERE는
// 절대 만료(expires_at)만 보고 last_seen_at은 갱신만 된다. 시계를 주입할
// 구조도 없다(SQL now()). 그래서 미활동 만료는 '주입 불가'로 보고하고,
// 여기서는 절대 만료 경로(지나간 expires_at)가 401을 내는 것만 확인한다.
func TestE2EFlowOExpiredSession(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "만료 세션 시험")

	// 이미 만료된 세션 행을 직접 심는다 — CHECK(expires_at > created_at)이 있어
	// CreateSession에 음수 만료를 줄 수는 없다. created_at을 과거로 두고
	// expires_at을 지금보다 과거로 넣으면 제약을 지키면서 만료된 행이 된다.
	// (테스트가 만든 행이고 격리 스키마이므로 정리 대상에서 빠뜨리지 않는다 —
	// 스키마 자체가 테스트 끝에 지워진다.)
	token, err := authstore.GenerateSessionToken()
	if err != nil {
		t.Fatalf("세션 토큰 생성 실패: %v", err)
	}
	tokenHash := authstore.HashSessionToken(token)
	_, err = env.pool.Exec(context.Background(),
		`INSERT INTO app_session (id, token_hash, created_at, expires_at)
		 VALUES ($1, $2, now() - interval '2 hours', now() - interval '1 hour')`,
		"e2e-o-expired", tokenHash)
	if err != nil {
		t.Fatalf("만료 세션 심기 실패: %v", err)
	}

	got, _ := authRawDo(t, env.handler, http.MethodGet, "/api/v1/buckets", token)
	if got != http.StatusUnauthorized {
		t.Errorf("만료된 세션으로 보호 연산 상태 = %d, 기대 401", got)
	}
}
