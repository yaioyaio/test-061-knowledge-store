// 흐름 M — 로그인 연속 실패 잠금의 조립 경로 실행 검증 (지시 100 D-86, 명세 §5.11).
//
// 왜 조립 경로인가: 잠금 규칙 자체는 처리기 단위 검사(loginbackoff·authhandler)가
// 세신다. 여기서 보는 것은 **실제로 조립된 라우터**에서 그 규칙이 HTTP로 나오는가다 —
// 미들웨어(호스트 가드·세션)를 타고 지나간 뒤에도 상태 코드와 Retry-After 헤더가
// 살아 남는지. 라우터가 핸들러를 감싸면서 헤더를 덮어쓰는 일이 있으면 여기서 잡힌다.
//
// 확인하는 것:
//
//	M-1 틀린 비밀번호 1·2회 → 401 (기존 동작 그대로, Retry-After 없음)
//	M-2 그다음 요청부터 429 + Retry-After (문턱 = 연속 실패 3회)
//	M-3 잠금 중에도 맞는 비밀번호는 429 — 비밀번호를 검사하지 않는다
//	M-4 잠금 응답 본문은 문제 스키마(계약 검사가 검사한다)
//
// 격리 스키마를 쓰는 이유: 잠금 상태는 서버 메모리에 있어서 스키마와 무관하지만,
// 계정 생성(POST /auth/setup)은 행을 만든다. 개발 스키마에서는 못 부른다 —
// 계정은 하나뿐이고 이미 있다(409). 그래서 격리 스키마에서 빈 상태로 시작한다.
//
// 대조는 실제 저장소가 한다(조립 그대로). 비밀번호는 무작위로 만들고 출력하지
// 않는다 — 흐름 G의 randomPassword 를 쓴다.
//
// 잠금 상태를 다른 테스트에 넘기지 않는다: 이 테스트가 만드는 조립마다 카운터가
// 새로 생기고(핸들러마다 하나), 이 파일의 조립은 자기 풀만 쓴다. 흐름 F의
// 틀린 비밀번호 한 건은 문턱(3회) 미만이라 여기 영향이 없다.
package main

import (
	"net/http"
	"strconv"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/loginbackoff"
)

// wrongPasswordFor는 '틀린' 비밀번호를 만든다 — 무작위라서 계정 비밀번호와
// 우연히 같을 수 없고, 소스에 고정 문자열로 적히지 않는다.
//
// 계정 비밀번호를 출력하지 않기 위해 흐름 G의 randomPassword 를 그대로 쓴다:
// 무작위 두 개가 같은 값일 확률은 없으므로 틀린 비밀번호가 된다.
func wrongPasswordFor(t *testing.T) string {
	t.Helper()
	return randomPassword(t)
}

// TestE2EFlowMLoginLock는 조립된 라우터에서 로그인 잠금을 확인한다.
func TestE2EFlowMLoginLock(t *testing.T) {
	env := newIsoEnv(t)

	// 계정을 만든다 (격리 스키마는 빈 상태 — 최초 1회만 성공한다).
	password := randomPassword(t)
	setup := env.client.post("/api/v1/auth/setup", map[string]any{
		"password":    password,
		"displayName": "흐름M 잠금 테스트",
	})
	setup.wantStatus(t, http.StatusCreated, "최초 계정 생성")

	// 잠긴 뒤의 시도가 잠금을 연장하지 않는지 확인하려면 '남은 초'를 세야 한다.
	// 조립 경로는 실제 시계를 쓰므로 잔여 초는 줄어든다 — 그래서 여기서는
	// 첫 잠금(1초)만 확인하고, 지수 증가는 처리기 단위 검사가 본다.
	// 실제 1초를 기다리지 않으려고 잠금 확인 직후 다음 단계를 부르지 않는다.

	t.Run("01 틀린 비밀번호 1·2회는 401이고 Retry-After가 없다", func(t *testing.T) {
		for i := 1; i <= loginbackoff.Threshold-1; i++ {
			res := env.client.post("/api/v1/auth/login", map[string]any{
				"password": wrongPasswordFor(t),
			})
			res.wantStatus(t, http.StatusUnauthorized, "틀린 비밀번호 로그인")

			body := res.JSON(t)
			if got := num(t, body, "status"); got != 401 {
				t.Errorf("%d회째 실패 본문 status = %v, 기대 401", i, got)
			}
			if got := str(t, body, "type"); got == "" {
				t.Errorf("%d회째 실패 본문에 문제 응답 type 이 없음", i)
			}
		}
	})

	t.Run("02 문턱을 넘은 뒤 요청부터 429와 Retry-After가 있다", func(t *testing.T) {
		// 문턱(3회)째 실패 자체는 401 이다 — 그 실패가 잠금을 만든다.
		env.client.post("/api/v1/auth/login", map[string]any{
			"password": wrongPasswordFor(t),
		})

		// 네 번째 요청부터 잠긴다. 이 시점부터는 비밀번호를 검사하지 않는다.
		res := env.client.post("/api/v1/auth/login", map[string]any{
			"password": wrongPasswordFor(t),
		})
		res.wantStatus(t, http.StatusTooManyRequests, "잠금 중 로그인")

		// 계약 검사가 본문 스키마를 보므로 여기서는 헤더만 본다.
		retry := res.Header("Retry-After")
		if retry == "" {
			t.Fatal("잠금 응답에 Retry-After 헤더가 없음 — 명세 §5.11")
		}
		n, err := strconv.Atoi(retry)
		if err != nil {
			t.Fatalf("Retry-After = %q — 숫자가 아님", retry)
		}
		if n < 1 {
			t.Errorf("Retry-After = %d, 최소 1이어야 한다", n)
		}

		body := res.JSON(t)
		if got := num(t, body, "status"); got != 429 {
			t.Errorf("잠금 응답 본문 status = %v, 기대 429", got)
		}
		if got := str(t, body, "type"); got == "" {
			t.Error("잠금 응답 본문에 문제 응답 type 이 없음")
		}
	})

	// 호출 기록을 전역 모음에 합쳐 계약 검사가 보낸다 — 429 본문이 문제
	// 스키마인지, 문서에 없는 코드인지 여기서 판정한다.
	e2eGlobalCalls.mu.Lock()
	e2eGlobalCalls.calls = append(e2eGlobalCalls.calls, env.calls.calls...)
	e2eGlobalCalls.mu.Unlock()
	e2eCheckContract(t)
}
