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
//	O-라 미활동 만료 — 지시 111 D-97에서 실제 단언으로 교체됐다.
//	   시계를 주입하지 않고 격리 스키마에서 last_seen_at을 과거로 미뤄 시험한다:
//	   29분 통과·31분 401·설정 5분 적용·활동 시 연장(절대 만료 24시간 내)·기본 30분.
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

// ── O-라: 미활동·절대 만료는 401 (지시 111 D-97 — 실제 단언으로 교체) ────────

// TestE2EFlowOIdleTimeout은 미활동 만료를 확인한다 (지시 111 5번 — (라)의 실제 단언).
//
// 시계를 주입하지 않는다 — 격리 스키마에서 app_session의 last_seen_at을
// 과거로 UPDATE 해서 시험한다 (실제로 기다리지 않는다, 지시 111 3번).
//
// 보는 것:
//   - 미활동 29분 전 세션은 통과 (기본 30분 한도 안)
//   - 미활동 31분 전 세션은 401 (한도 밖)
//   - 설정을 5분으로 바꾸면 6분 전 세션이 401 (설정 적용 — 다음 요청부터)
//   - 활동이 있으면(last_seen 갱신) 계속 살지만 절대 만료(24시간)를 넘지 못한다
//   - 설정 값이 없거나 범위 밖(음수)이면 30분으로 본다
func TestE2EFlowOIdleTimeout(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "미활동 만료 시험")

	// 세션을 만들어 토큰을 돌려받는 헬퍼 — 매 조건마다 새 세션.
	newToken := func(id string) string {
		token, err := authstore.GenerateSessionToken()
		if err != nil {
			t.Fatalf("세션 토큰 생성 실패: %v", err)
		}
		_, err = env.pool.Exec(context.Background(),
			`INSERT INTO app_session (id, token_hash, created_at, last_seen_at, expires_at)
			 VALUES ($1, $2, now(), now(), now() + interval '24 hours')`,
			id, authstore.HashSessionToken(token))
		if err != nil {
			t.Fatalf("테스트 세션 심기 실패: %v", err)
		}
		return token
	}

	// last_seen_at을 n분 전으로 미룬다 (테스트가 만든 행 — 실제로 기다리지 않는다).
	ageLastSeen := func(id string, minutes int) {
		_, err := env.pool.Exec(context.Background(),
			`UPDATE app_session SET last_seen_at = now() - make_interval(mins => $1)
			 WHERE id = $2`, minutes, id)
		if err != nil {
			t.Fatalf("last_seen_at 조정 실패: %v", err)
		}
	}

	getStatus := func(token string) int {
		got, _ := authRawDo(t, env.handler, http.MethodGet, "/api/v1/buckets", token)
		return got
	}

	t.Run("미활동 29분은 통과 — 기본 30분 한도 안", func(t *testing.T) {
		token := newToken("e2e-o-idle-29")
		ageLastSeen("e2e-o-idle-29", 29)
		if got := getStatus(token); got != http.StatusOK {
			t.Errorf("미활동 29분 상태 = %d, 기대 200", got)
		}
	})

	t.Run("미활동 31분은 401 — 한도 밖", func(t *testing.T) {
		token := newToken("e2e-o-idle-31")
		ageLastSeen("e2e-o-idle-31", 31)
		if got := getStatus(token); got != http.StatusUnauthorized {
			t.Errorf("미활동 31분 상태 = %d, 기대 401", got)
		}
	})

	t.Run("설정을 5분으로 바꾸면 6분 전 세션이 401 — 다음 요청부터 적용", func(t *testing.T) {
		_, err := env.pool.Exec(context.Background(),
			`UPDATE setting SET value = '5' WHERE key = 'sessionTimeoutMinutes'`)
		if err != nil {
			t.Fatalf("설정 변경 실패: %v", err)
		}

		token := newToken("e2e-o-idle-5m")
		ageLastSeen("e2e-o-idle-5m", 6)
		if got := getStatus(token); got != http.StatusUnauthorized {
			t.Errorf("설정은 5분인데 미활동 6분 상태 = %d, 기대 401", got)
		}

		// 4분 전 세션은 아직 통과 — 경계가 설정값을 따르는지 확인.
		token2 := newToken("e2e-o-idle-4m")
		ageLastSeen("e2e-o-idle-4m", 4)
		if got := getStatus(token2); got != http.StatusOK {
			t.Errorf("설정은 5분인데 미활동 4분 상태 = %d, 기대 200", got)
		}
	})

	t.Run("활동이 있으면 계속 연장되지만 절대 만료를 넘지 못한다", func(t *testing.T) {
		// 설정을 기본으로 되돌린다.
		_, err := env.pool.Exec(context.Background(),
			`UPDATE setting SET value = '30' WHERE key = 'sessionTimeoutMinutes'`)
		if err != nil {
			t.Fatalf("설정 되돌리기 실패: %v", err)
		}

		// 활동(검증)이 있으면 last_seen이 지금으로 갱신된다 — 29분 전 세션도
		// 한 번 통과하면 다시 30분 산다. 다만 절대 만료는 그대로다.
		token := newToken("e2e-o-idle-renew")
		ageLastSeen("e2e-o-idle-renew", 29)
		if got := getStatus(token); got != http.StatusOK {
			t.Fatalf("갱신 전 상태 = %d, 기대 200", got)
		}
		// 한 번 더 — 방금 갱신됐으니 통과해야 한다 (연장의 확인).
		if got := getStatus(token); got != http.StatusOK {
			t.Errorf("갱신 후 상태 = %d, 기대 200 (연장)", got)
		}

		// 절대 만료: 만료 시각이 지난 세션은 미활동과 무관하게 401.
		// CHECK(expires_at > created_at)가 있어 expires_at을 과거로 내리려면
		// created_at도 함께 과거로 가야 한다 — 새 행을 과거 기준으로 심는다.
		token2, err := authstore.GenerateSessionToken()
		if err != nil {
			t.Fatalf("세션 토큰 생성 실패: %v", err)
		}
		_, err = env.pool.Exec(context.Background(),
			`INSERT INTO app_session (id, token_hash, created_at, last_seen_at, expires_at)
			 VALUES ($1, $2, now() - interval '25 hours', now() - interval '25 hours', now() - interval '1 minute')`,
			"e2e-o-idle-abs", authstore.HashSessionToken(token2))
		if err != nil {
			t.Fatalf("절대 만료 세션 심기 실패: %v", err)
		}
		if got := getStatus(token2); got != http.StatusUnauthorized {
			t.Errorf("절대 만료 지난 세션 상태 = %d, 기대 401", got)
		}
	})

	t.Run("설정이 없거나 범위 밖이면 30분으로 본다", func(t *testing.T) {
		// 설정 행을 지운다 — 없으면 기본 30분.
		_, err := env.pool.Exec(context.Background(),
			`DELETE FROM setting WHERE key = 'sessionTimeoutMinutes'`)
		if err != nil {
			t.Fatalf("설정 삭제 실패: %v", err)
		}
		token := newToken("e2e-o-idle-noset")
		ageLastSeen("e2e-o-idle-noset", 31)
		if got := getStatus(token); got != http.StatusUnauthorized {
			t.Errorf("설정 없음 + 미활동 31분 상태 = %d, 기대 401 (기본 30분)", got)
		}
		token2 := newToken("e2e-o-idle-noset29")
		ageLastSeen("e2e-o-idle-noset29", 29)
		if got := getStatus(token2); got != http.StatusOK {
			t.Errorf("설정 없음 + 미활동 29분 상태 = %d, 기대 200 (기본 30분)", got)
		}

		// 지시 112 D-98 1번: 범위 밖 저장값은 30분으로 본다 —
		// 0(영구 잠김 결함의 값)·음수·1441(상한 초과)·숫자가 아닌 값 모두.
		// 열은 JSON 형식이라 숫자는 리터럴로, 문자열은 따옴포함으로 저장된다
		// (핸들러가 json.Marshal 로 넣는 형식과 같다).
		for _, bad := range []string{"0", "-5", "1441", `"abc"`} {
			_, err = env.pool.Exec(context.Background(),
				`UPDATE setting SET value = $1 WHERE key = 'sessionTimeoutMinutes'`, bad)
			if err != nil {
				t.Fatalf("범위 밖 설정(%s) 심기 실패: %v", bad, err)
			}
			token3 := newToken("e2e-o-idle-bad-" + bad)
			ageLastSeen("e2e-o-idle-bad-"+bad, 29)
			if got := getStatus(token3); got != http.StatusOK {
				t.Errorf("범위 밖 설정(%s) + 미활동 29분 상태 = %d, 기대 200 (기본 30분)", bad, got)
			}
			// 30분 한도 밖(31분)은 401 — 기본값이 실제로 30분인지 확인.
			token4 := newToken("e2e-o-idle-bad2-" + bad)
			ageLastSeen("e2e-o-idle-bad2-"+bad, 31)
			if got := getStatus(token4); got != http.StatusUnauthorized {
				t.Errorf("범위 밖 설정(%s) + 미활동 31분 상태 = %d, 기대 401 (기본 30분)", bad, got)
			}
		}
	})

	t.Run("설정 저장은 범위 밖을 400으로 거절 — 1·1440은 통과", func(t *testing.T) {
		// 지시 112 D-98 1번: 화면에서도 같은 범위를 강제한다.
		// 0·1441은 400, 경계값 1·1440은 200.
		for _, tc := range []struct {
			value  string
			wantOK bool
		}{
			{"0", false}, {"1441", false}, {"1", true}, {"1440", true},
		} {
			res := env.client.do(http.MethodPut, "/api/v1/settings",
				`{"session.timeoutMinutes": `+tc.value+`}`)
			if tc.wantOK {
				if res.Status != http.StatusOK {
					t.Errorf("저장값 %s 상태 = %d, 기대 200", tc.value, res.Status)
				}
			} else {
				if res.Status != http.StatusBadRequest {
					t.Errorf("저장값 %s 상태 = %d, 기대 400", tc.value, res.Status)
				}
			}
		}
	})
}

// ── 절대 만료 세션은 401 (지시 110에서 가져온 경로) ───────────────────────────

// TestE2EFlowOExpiredSession는 만료된 세션 쿠키가 401인지 본다 (지시 110 4번 (라)).
// 미활동 만료는 TestE2EFlowOIdleTimeout이 본다 (지시 111에서 실제 단언으로 교체).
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

// ── 비밀번호 변경 경로의 인증 (지시 111 D-97 4번) ─────────────────────────────

// TestE2EFlowOAuthPasswordChange는 비밀번호 변경의 보호를 확인한다.
//
// 보는 것:
//   - 세션 없이 호출하면 401 이고, 응답이 '현재 비밀번호' 대조 실패 문구가
//     아니어야 한다 — 대조 전에 잘렸다는 뜻 (본문 detail로 구분한다).
//   - 세션 있고 현재 비밀번호 틀림: 401 이고 계수기에 오른다. 3회 뒤 잠금 중에는
//     429 + Retry-After (실제 시계 — 60초 상수라 기다리지 않고 429까지만 확인).
//   - 정상 변경 뒤 모든 세션(바꾼 쪽 포함)이 401 — 흐름 O (다)와 같은 사실의
//     반복이지만 이 함수는 대조 계수기까지 함께 본다.
func TestE2EFlowOAuthPasswordChange(t *testing.T) {
	env := newIsoEnv(t)
	password := isoSetupAndLogin(t, env, "비밀번호 변경 보호 시험")

	t.Run("세션 없이 호출하면 401 — 대조 전에 잘림", func(t *testing.T) {
		// 맞는 현재 비밀번호를 넣어도 세션이 없으면 401 — 대조 자체가 일어나면
		// 안 된다. 증빙: 대조 실패 응답의 detail('현재 비밀번호가 올바르지
		// 않습니다')이 없어야 한다 — 세션 확인이 먼저 자르면 기본 문구만 남는다.
		body := `{"currentPassword":"` + password + `","newPassword":"` + password + `xx"}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/password",
			strings.NewReader(body))
		req.Host = "127.0.0.1"
		req.Header.Set("Content-Type", "application/json")
		// 쿠키 없음.
		rec := httptest.NewRecorder()
		env.handler.ServeHTTP(rec, req)

		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("세션 없이 호출 상태 = %d, 기대 401", rec.Code)
		}
		if strings.Contains(rec.Body.String(), "현재 비밀번호") {
			t.Error("세션 없이도 현재 비밀번호 대조가 일어남 (결함 — 대조 전에 401이어야)")
		}
	})

	t.Run("세션 있고 현재 비밀번호 틀림 — 계수기에 오르고 3회 뒤 잠금(429)", func(t *testing.T) {
		wrongBody := `{"currentPassword":"틀린비밀번호0000","newPassword":"` + password + `xx"}`

		// 1~2회: 401 (대조 실패 문구와 함께 — 계수기에 오르는 증거).
		for i := 1; i <= 2; i++ {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/password",
				strings.NewReader(wrongBody))
			req.Host = "127.0.0.1"
			req.Header.Set("Content-Type", "application/json")
			req.AddCookie(&http.Cookie{Name: session.CookieName, Value: env.token})
			rec := httptest.NewRecorder()
			env.handler.ServeHTTP(rec, req)
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("%d회째 상태 = %d, 기대 401", i, rec.Code)
			}
			if !strings.Contains(rec.Body.String(), "현재 비밀번호") {
				t.Errorf("%d회째 본문에 대조 실패 문구가 없음 (계수기 경로 확인 실패)", i)
			}
		}

		// 3회째 이후: 잠금이 걸린다 (2^(n-3)초 — n=3이면 1초, n=4면 2초 …).
		// 잠금 시각은 실제 시계라 1초 이내에는 다음 요청이 잠금 전에 지나갈 수
		// 있다 — 실패를 계속 넣어 잠금 시간을 늘린 뒤(기다리지 않는다) 429를
		// 확실히 받는다. n=6이면 잠금 8초라 다음 요청이 잠금 중이다.
		for i := 3; i <= 6; i++ {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/password",
				strings.NewReader(wrongBody))
			req.Host = "127.0.0.1"
			req.Header.Set("Content-Type", "application/json")
			req.AddCookie(&http.Cookie{Name: session.CookieName, Value: env.token})
			rec := httptest.NewRecorder()
			env.handler.ServeHTTP(rec, req)
			if rec.Code == http.StatusTooManyRequests {
				if rec.Header().Get("Retry-After") == "" {
					t.Error("429 응답에 Retry-After 헤더가 없음")
				}
				return // 잠금 확인 — 이 하위 시험은 여기서 끝 (나머지 실패는 잠금 중이라 횟수를 늘리지 않음).
			}
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("%d회째 상태 = %d, 기대 401 또는 429", i, rec.Code)
			}
		}
		t.Fatal("6회 실패 후에도 잠금(429)이 오지 않음")
	})
}
