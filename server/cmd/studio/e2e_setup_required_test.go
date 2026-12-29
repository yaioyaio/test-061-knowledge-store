// 흐름 P — 계정 미설정 안내 (지시 125 D-111, 명세 §5).
//
// 왜 필요한가: 계정이 하나도 없는 상태에서 웹 첫 화면을 열면 로그인 화면으로만
// 간다. 로그인 화면에는 비밀번호 칸과 버튼뿐이라 계정을 만들 길이 없고, 사용자는
// 주소창에 경로를 직접 쳐야만 계정 설정에 들어갈 수 있다. 실제로 사용자가 계정
// 설정에서 막혔다. 원인은 세션 조회 응답이 '계정이 아직 없는지'를 말해주지
// 않기 때문이다 — 계정 유무는 서버가 이미 알고 있다(계정 생성이 행 개수를 본다).
//
// 확인하는 것 (지시 125 결정 1):
//
//	P-1 계정이 없는 상태에서 GET /auth/session → setupRequired = true
//	P-2 계정을 만든 뒤 같은 조회 → setupRequired = false
//	P-3 로그인한 뒤에도 false (로그인 여부와 무관하게 항상 실림)
//
// 격리 스키마를 쓰는 이유: 계정 생성은 행을 만든다. 개발 스키마에서는 못 부른다
// (계정이 하나뿐이고 이미 있다 — 409). 흐름 M과 같은 이유다.
//
// 대조는 실제 저장소가 한다(조립 그대로). 비밀번호는 무작위로 만들고 출력하지
// 않는다 — 흐름 G의 randomPassword 를 쓴다.
package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/session"
)

// loginExisting 는 이미 있는 계정으로 로그인하고 세션 쿠키를 클라이언트에 넣는다.
//
// e2eClient.do 는 응답 쿠키를 버리므로 로그인은 직접 요청을 보내야 한다
// (isoSetupAndLogin 과 같은 방식 — 이 파일도 그 규칙을 따른다).
// 상태 코드를 돌려주고, 토큰 값은 로그·리턴에 싣지 않는다.
func loginExisting(t *testing.T, env *isoEnv, password string) int {
	t.Helper()

	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login",
		strings.NewReader(`{"password":"`+password+`"}`))
	req.Host = "127.0.0.1"
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	env.handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		return rec.Code
	}

	var token string
	for _, c := range rec.Result().Cookies() {
		if c.Name == session.CookieName {
			token = c.Value
			break
		}
	}
	if token == "" {
		t.Fatal("로그인 응답에 세션 쿠키가 없음")
	}
	env.client.token = token
	return rec.Code
}

// TestE2EFlowPSetupRequired는 조립된 라우터에서 setupRequired 를 확인한다.
func TestE2EFlowPSetupRequired(t *testing.T) {
	env := newIsoEnv(t)

	// P-1 계정이 없음 — 토큰 없는 클라이언트로 부른다.
	t.Run("P-1 계정이 없으면 setupRequired 는 true", func(t *testing.T) {
		res := env.client.get("/api/v1/auth/session")
		res.wantStatus(t, http.StatusOK, "계정 없음의 세션 조회")
		body := res.JSON(t)

		if got, ok := body["setupRequired"].(bool); !ok {
			t.Errorf("setupRequired 칸이 없음 또는 불리언 아님 — 값 %v (본문에 있는 칸: 확인 필요)",
				body["setupRequired"])
		} else if !got {
			t.Error("계정이 없는데 setupRequired = false — 웹이 설정 화면으로 갈 수 없다")
		}
		// 로그인은 아직 못 했다 — 로그인 여부 칸은 그대로다.
		if got, ok := body["authenticated"].(bool); !ok || got {
			t.Errorf("계정 없는 상태에서 authenticated = %v, 기대 false", body["authenticated"])
		}
		t.Logf("[지시 125] 계정 없음: setupRequired = %v", body["setupRequired"])
	})

	// 계정을 만든다 (격리 스키마는 빈 상태 — 최초 1회만 성공한다).
	password := randomPassword(t)
	setup := env.client.post("/api/v1/auth/setup", map[string]any{
		"password":    password,
		"displayName": "흐름P 미설정 안내",
	})
	setup.wantStatus(t, http.StatusCreated, "최초 계정 생성")

	// P-2 계정이 있음 — 아직 로그인 전.
	t.Run("P-2 계정이 있으면 setupRequired 는 false (로그인 전)", func(t *testing.T) {
		res := env.client.get("/api/v1/auth/session")
		res.wantStatus(t, http.StatusOK, "계정 있음(미로그인)의 세션 조회")
		body := res.JSON(t)

		if got, ok := body["setupRequired"].(bool); !ok {
			t.Errorf("setupRequired 칸이 없음 또는 불리언 아님 — 값 %v", body["setupRequired"])
		} else if got {
			t.Error("계정이 있는데 setupRequired = true — 웹이 설정 화면으로 되돌아간다")
		}
		t.Logf("[지시 125] 계정 있음(미로그인): setupRequired = %v", body["setupRequired"])
	})

	// P-3 로그인한 뒤에도 false — 로그인 여부와 무관하게 항상 실려야 한다.
	// 로그인은 쿠키를 읽어 클라이언트에 넣어야 후속 요청이 실리므로 기존
	// 도우미(isoSetupAndLogin 과 같은 방식)를 쓴다. 여기서는 계정이 이미 있어서
	// 생성을 건너뛰고 로그인만 한다.
	t.Run("P-3 로그인 뒤에도 setupRequired 는 false", func(t *testing.T) {
		login := loginExisting(t, env, password)
		if login != http.StatusOK {
			t.Fatalf("로그인 상태 = %d, 기대 200", login)
		}

		res := env.client.get("/api/v1/auth/session")
		res.wantStatus(t, http.StatusOK, "로그인 뒤 세션 조회")
		body := res.JSON(t)

		if got, ok := body["authenticated"].(bool); !ok || !got {
			t.Errorf("로그인 뒤 authenticated = %v, 기대 true", body["authenticated"])
		}
		if got, ok := body["setupRequired"].(bool); !ok || got {
			t.Errorf("로그인 뒤 setupRequired = %v, 기대 false", body["setupRequired"])
		}
		t.Logf("[지시 125] 로그인 뒤: setupRequired = %v, authenticated = %v",
			body["setupRequired"], body["authenticated"])
	})

	// 조회 실패 주입 — 계정 유무를 못 구하는 상황을 만든다 (결정 1).
	// 방식은 저장소의 기존 실패 주입과 같다: 격리 스키마 안에서만 무언가를
	// 고쳐 실패시키고 끝나면 되돌린다. 여기서는 계정 표를 잠시 다른 이름으로
	// 돌려 두어 읽기만 실패하게 한다 — 표 자체는 남기고, 스키마가 통째로
	// 정리되므로 다른 시험에 남지 않는다.
	t.Run("P-4 계정 유무 조회가 실패하면 500이 아니라 false 로 답한다", func(t *testing.T) {
		ctx := context.Background()
		pool := env.pool

		if _, err := pool.Exec(ctx, `ALTER TABLE app_user RENAME TO app_user_hidden`); err != nil {
			t.Fatalf("표 이름 바꾸기 실패: %v", err)
		}
		// 되돌린다 — 이 스키마를 쓰는 뒤 단계가 있으면 표가 제 자리를 받아야 한다.
		t.Cleanup(func() {
			_, _ = pool.Exec(context.Background(),
				`ALTER TABLE app_user_hidden RENAME TO app_user`)
		})

		res := env.client.get("/api/v1/auth/session")
		// 로그인 화면을 죽이지 않는다 — 500 이 아니라 200 이여야 한다.
		res.wantStatus(t, http.StatusOK, "조회 실패 때의 세션 응답")
		body := res.JSON(t)

		if got, ok := body["setupRequired"].(bool); !ok || got {
			t.Errorf("조회 실패 때 setupRequired = %v, 기대 false — 로그인 화면을 살리기 위한 답",
				body["setupRequired"])
		}
		t.Logf("[지시 125] 조회 실패: 상태 200, setupRequired = %v (500 을 내지 않고 warn 만 남긴다)",
			body["setupRequired"])
	})
}
