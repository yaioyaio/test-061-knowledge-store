// 지시 100 D-86 — POST /auth/login 연속 실패 잠금의 핸들러 동작 검사 (명세 §5.11).
//
// 왜 핸들러 단위인가: 잠금 규칙 자체는 loginbackoff 패키지가 세신다. 여기에서
// 보는 것은 그 규칙이 HTTP 응답으로 어떻게 보이는지다 — 몇 번째 요청부터
// 상태 코드가 401에서 429로 바뀌는지, Retry-After 가 붙는지, 잠금 중 요청이
// 횟수를 늘리지 않는지. 이 둘을 한 검사에 섞으면 실패 위치를 읽기 어렵다.
//
// 시계는 주입한다: 잠금 해제를 실제 60초를 기다리지 않는다.
// 대조도 주입한다: 실제 계정을 만들고 세션 행을 쌓지 않는다 — 잠금 동작은
// 대조 결과와 무관하므로 대조를 바꿔도 규칙이 보이는 값은 달라지지 않는다.
// 잠금 상태가 새지 않으려고 핸들러마다 새로 만든다(조립마다 새 카운터).
//
// 잠금 규칙은 두 갈래로 확인한다: 성공으로 카운트를 리셋하지 않는 경로
// (연속 실패가 이어지는 실제 공격 모양)와, 성공으로 리셋되는 경로.
// 전자는 '문턱을 넘은 뒤 몇 초마다 다시 시도할 수 있는지'를, 후자는
// '리셋 뒤 다시 문턱까지 몇 번이 필요한지'를 본다.
package authhandler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/yaioyaio/knowledge-studio/server/internal/authstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/loginbackoff"
)

// testClock 은 테스트가 당기는 시계다.
type testClock struct {
	mu sync.Mutex
	t  time.Time
}

func newTestClock() *testClock {
	return &testClock{t: time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)}
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

// Advance 는 시계를 n초 앞으로 옮긴다. 소수 초는 쓰지 않는다 — Retry-After 가
// 초 단위 올림이라 테스트가 초 단위 규칙과 어긋나지 않게 하려고.
func (c *testClock) Advance(n int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(time.Duration(n) * time.Second)
}

// fakeLogin 은 대조를 대신한다. 맞는 비밀번호를 호출자가 정한다.
type fakeLogin struct {
	mu       sync.Mutex
	correct  string
	attempts int
}

func (f *fakeLogin) fn() loginFunc {
	return func(_ *http.Request, password string) (*authstore.Session, string, error) {
		f.mu.Lock()
		f.attempts++
		f.mu.Unlock()
		if password != f.correct {
			return nil, "", authstore.ErrInvalidCredentials
		}
		// 토큰은 쿠키 값으로 실려 나가므로 ASCII 로 둔다 — 쿠키 값에 한글이
		// 있으면 표준 라이브러리가 버리고 경고를 남긴다(이 검사와 무관한 소음).
		return &authstore.Session{ID: "테스트-세션", ExpiresAt: time.Now().Add(time.Hour)}, "test-session-token", nil
	}
}

func (f *fakeLogin) Attempts() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.attempts
}

// newLockHandler 는 잠금 시계와 대조를 주입한 핸들러를 만든다.
// 로거는 출력이 없게 둔다 — 이 검사는 로그 내용이 아니라 응답을 본다.
// 로그에 싣는 값은 아래 로그인 방어 로그 검사에서 따로 본다.
func newLockHandler(clock *testClock, login *fakeLogin) *Handler {
	h := &Handler{
		log:             logging.WithWriter(nil),
		idleTimeout:     time.Minute * 30,
		absoluteTimeout: time.Hour * 24,
		backoff:         loginbackoff.New(clock.Now),
	}
	h.loginFn = login.fn()
	return h
}

// loginResult 는 로그인 한 번의 응답 요약이다.
type loginResult struct {
	status     int
	retryAfter string
	code       string
}

// postLogin 은 로그인을 부르고 응답 요약을 돌려준다.
func postLogin(t *testing.T, h *Handler, password string) loginResult {
	t.Helper()

	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login",
		strings.NewReader(`{"password":`+jsonQuote(password)+`}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()

	h.Login(rec, req)

	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	return loginResult{
		status:     rec.Code,
		retryAfter: rec.Header().Get("Retry-After"),
		code:       problemCodeOf(body),
	}
}

// problemCodeOf 는 문제 응답 본문에서 오류 코드를 뽑는다.
// 코드는 type 필드의 끝 부분이다(접두사 + 코드 — 문제 패키지 baseURL).
func problemCodeOf(body map[string]any) string {
	typ, _ := body["type"].(string)
	const sep = "/errors/"
	if i := strings.LastIndex(typ, sep); i >= 0 {
		return typ[i+len(sep):]
	}
	return ""
}

// jsonQuote 는 문자열을 JSON 리터럴로 바꾼다 (테스트 본문 만들기용).
func jsonQuote(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// 실패 1·2회는 401 이고, 3회째 실패가 만든 잠금부터 429 + Retry-After 1 이다.
// 잠금 중에는 맞는 비밀번호도 429이고 대조를 부르지 않는다.
func TestLoginLockStartsAtThirdFailure(t *testing.T) {
	clock := newTestClock()
	login := &fakeLogin{correct: "맞는-비밀번호"}
	h := newLockHandler(clock, login)

	for i := 1; i <= 3; i++ {
		got := postLogin(t, h, "틀린-비밀번호")
		if got.status != http.StatusUnauthorized {
			t.Errorf("%d회째 실패 상태 = %d, 기대 401 (잠금은 그 다음 요청부터)", i, got.status)
		}
		if got.retryAfter != "" {
			t.Errorf("%d회째 실패에 Retry-After=%q 가 붙음 — 잠기기 전 응답에 붙으면 안 된다", i, got.retryAfter)
		}
		// 본문은 기존과 같다 — 계정 존재 여부가 드러나지 않는 한 문장.
		if got.code != "session-expired" {
			t.Errorf("%d회째 실패 code = %q, 기대 session-expired (기존 동작 유지)", i, got.code)
		}
	}

	// 네 번째 요청부터 429 — 이 시점부터 비밀번호를 검사하지 않는다.
	before := login.Attempts()
	got := postLogin(t, h, "맞는-비밀번호") // 잠금 중에는 맞는 비밀번호라도 429
	if got.status != http.StatusTooManyRequests {
		t.Errorf("잠금 첫 요청 상태 = %d, 기대 429", got.status)
	}
	if got.retryAfter != "1" {
		t.Errorf("Retry-After = %q, 기대 \"1\" (2^(3-3) = 1초)", got.retryAfter)
	}
	if got.code != "rate-limited" {
		t.Errorf("잠금 응답 code = %q, 기대 rate-limited", got.code)
	}
	if login.Attempts() != before {
		t.Errorf("잠금 중 대조 호출 수 = %d → %d, 늘면 안 된다", before, login.Attempts())
	}

	// 잠금 중 요청은 횟수를 늘리지 않는다 — 시계를 옮겨도 남은 초가 그대로다.
	clock.Advance(1)
	got = postLogin(t, h, "틀린-비밀번호")
	if got.status != http.StatusUnauthorized {
		t.Fatalf("잠금 해제 후 상태 = %d, 기대 401", got.status)
	}
}

// 잠금 시간이 지수로 커지고 상한 60초에서 멈춘다 (명세 §5.11).
//
// 경로는 연속 실패가 이어지는 공격 모양이다 — 잠금이 풀릴 때까지 성공하지 않는다.
// 잠금 중 요청은 횟수를 늘리지 않으므로 각 단계는 '잠김 확인 → 만료 대기 →
// 실패 한 번' 으로 흐르고, 실패 한 번이 만드는 잠금 초를 기대값과 대조한다.
func TestLoginLockGrowsExponentiallyAndCaps(t *testing.T) {
	clock := newTestClock()
	login := &fakeLogin{correct: "맞는-비밀번호"}
	h := newLockHandler(clock, login)

	// 단계마다 기대값: 잠긴 뒤 남은 초(= 그 실패가 만든 잠금)와 그 다음 실패의
	// 상태 코드. 잠긴 뒤 대기를 그 초만큼 하면 다음 실패에서 잠금이 풀리므로
	// 만료 직후 실패는 401 이고, 그다음 실패가 새 잠금을 만든다.
	type step struct {
		wait      int // 지금 잠금의 초 — 이만큼 시계를 옮긴다
		wantAfter int // 만료 후 실패 한 번의 상태 코드
	}
	steps := []step{
		{wait: 1, wantAfter: http.StatusUnauthorized},  // 4회째 → 2초 잠금
		{wait: 2, wantAfter: http.StatusUnauthorized},  // 5회째 → 4초 잠금
		{wait: 4, wantAfter: http.StatusUnauthorized},  // 6회째 → 8초 잠금
		{wait: 8, wantAfter: http.StatusUnauthorized},  // 7회째 → 16초 잠금
		{wait: 16, wantAfter: http.StatusUnauthorized}, // 8회째 → 32초 잠금
		{wait: 32, wantAfter: http.StatusUnauthorized}, // 9회째 → 상한 60초 잠금
		{wait: 60, wantAfter: http.StatusUnauthorized}, // 10회째 → 상한 유지 60초
		{wait: 60, wantAfter: http.StatusUnauthorized}, // 11회째 → 상한 유지 60초
	}

	// 문턱(3회)까지 실패를 넣고 잠긴다. 첫 잠금은 1초다.
	for i := 0; i < loginbackoff.Threshold; i++ {
		postLogin(t, h, "틀린-비밀번호")
	}
	got := postLogin(t, h, "틀린-비밀번호")
	if got.status != http.StatusTooManyRequests {
		t.Fatalf("문턱을 넘었는데 잠기지 않음: 상태 %d", got.status)
	}
	if got.retryAfter != "1" {
		t.Errorf("첫 잠금 Retry-After = %q, 기대 \"1\"초", got.retryAfter)
	}

	for i, s := range steps {
		// 잠금이 풀릴 때까지 시계를 옮긴다.
		clock.Advance(s.wait)

		// 만료 직후의 첫 실패는 401 이다 — 잠금이 풀렸으므로 대조가 일어난다.
		fail := postLogin(t, h, "틀린-비밀번호")
		if fail.status != s.wantAfter {
			t.Errorf("%d단계 만료 후 실패 상태 = %d, 기대 %d", i, fail.status, s.wantAfter)
		}

		// 이 실패가 만든 잠금을 다음 요청에서 확인한다.
		next := postLogin(t, h, "틀린-비밀번호")
		if next.status != http.StatusTooManyRequests {
			t.Errorf("%d단계 다음 실패의 잠금이 안 걸림: 상태 %d", i, next.status)
			continue
		}
		// 상한 확인 — 기대 초를 넘으면 안 된다.
		n, err := strconv.Atoi(next.retryAfter)
		if err != nil {
			t.Errorf("%d단계 Retry-After = %q — 숫자가 아님", i, next.retryAfter)
			continue
		}
		if n > loginbackoff.MaxLockSeconds {
			t.Errorf("%d단계 잠금 = %d초, 상한 %d초를 넘었다", i, n, loginbackoff.MaxLockSeconds)
		}
		// 지수 확인 — 이번 단계의 대기(=직전 잠금)의 두 배가 되거나 상한이다.
		want := s.wait * 2
		if want > loginbackoff.MaxLockSeconds {
			want = loginbackoff.MaxLockSeconds
		}
		if i == len(steps)-1 || s.wait >= loginbackoff.MaxLockSeconds {
			want = loginbackoff.MaxLockSeconds // 상한 구간
		}
		if n != want {
			t.Errorf("%d단계 다음 잠금 = %d초, 기대 %d초", i, n, want)
		}
	}
}

// 잠금이 풀린 뒤 맞는 비밀번호로 성공하면 200이고 카운트가 0으로 돌아간다 —
// 그다음 실패는 다시 1부터 세므로 바로 잠기지 않는다.
func TestLoginSuccessResetsCounter(t *testing.T) {
	clock := newTestClock()
	login := &fakeLogin{correct: "맞는-비밀번호"}
	h := newLockHandler(clock, login)

	// 문턱까지 실패로 잠근다.
	for i := 0; i < loginbackoff.Threshold; i++ {
		postLogin(t, h, "틀린-비밀번호")
	}
	if got := postLogin(t, h, "틀린-비밀번호"); got.status != http.StatusTooManyRequests {
		t.Fatalf("잠기지 않음: 상태 %d", got.status)
	}

	// 잠금이 풀린 뒤 성공한다.
	clock.Advance(loginbackoff.MaxLockSeconds)
	if got := postLogin(t, h, "맞는-비밀번호"); got.status != http.StatusOK {
		t.Fatalf("잠금 해제 후 성공 로그인 상태 = %d, 기대 200", got.status)
	}

	// 리셋 확인 — 실패가 다시 문턱까지 가야 잠긴다.
	for i := 1; i <= loginbackoff.Threshold-1; i++ {
		got := postLogin(t, h, "틀린-비밀번호")
		if got.status != http.StatusUnauthorized {
			t.Fatalf("리셋 뒤 %d회째 실패 상태 = %d, 기대 401 — 카운트가 0으로 안 돌아갔나", i, got.status)
		}
	}
}

// 동시 20개 실패 요청에도 경쟁이 없다 — 상태 코드는 401 또는 429 둘 중 하나이고,
// 429가 나온 뒤에는 카운트가 요청 수를 넘지 않는다. go test -race 로 본다.
func TestLoginConcurrentFailuresAreSafe(t *testing.T) {
	clock := newTestClock()
	login := &fakeLogin{correct: "맞는-비밀번호"}
	h := newLockHandler(clock, login)

	const n = 20
	var wg sync.WaitGroup
	codes := make([]int, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login",
				strings.NewReader(`{"password":"틀린-비밀번호"}`))
			rec := httptest.NewRecorder()
			h.Login(rec, req)
			codes[idx] = rec.Code
		}(i)
	}
	wg.Wait()

	unexpected := 0
	for i, c := range codes {
		if c != http.StatusUnauthorized && c != http.StatusTooManyRequests {
			t.Errorf("%d번째 동시 요청 상태 = %d, 401 또는 429여야 한다", i, c)
			unexpected++
		}
	}
	if unexpected > 0 {
		t.Fatalf("예상 밖 상태 코드 %d개", unexpected)
	}
	// 429가 하나라도 나왔다면 잠금이 실제로 걸린 것이다.
	sawLocked := false
	for _, c := range codes {
		if c == http.StatusTooManyRequests {
			sawLocked = true
		}
	}
	if !sawLocked {
		t.Error("20회 동시 실패 중 한 번도 429가 안 나옴 — 잠금이 걸리지 않았나")
	}
}

// 로그인 실패 로그에 연속 실패 수와 잠금 초가 싣히고, 비밀번호가 싣지 않는다.
func TestLoginFailureLogCarriesCountsNotSecrets(t *testing.T) {
	// 맞는 비밀번호와 틀린 비밀번호를 구분한다 — 둘이 같으면 대조가 성공하고
	// 실패 로그가 아예 남지 않는다(실제로 한 번 겪었다).
	const (
		correctPassword = "맞는-비밀번호-입니다"
		wrongPassword   = "틀린-비밀번호-입니다"
	)

	clock := newTestClock()
	login := &fakeLogin{correct: correctPassword}

	var buf strings.Builder
	h := &Handler{
		log:             logging.WithWriter(&buf),
		idleTimeout:     time.Minute * 30,
		absoluteTimeout: time.Hour * 24,
		backoff:         loginbackoff.New(clock.Now),
	}
	h.loginFn = login.fn()

	// 문턱까지 실패 — 마지막 실패는 잠금 초를 만든다.
	for i := 0; i < loginbackoff.Threshold; i++ {
		got := postLogin(t, h, wrongPassword)
		if got.status != http.StatusUnauthorized {
			t.Fatalf("%d회째 실패 상태 = %d, 기대 401 — 대조가 성공하고 있는 건 아닌가", i+1, got.status)
		}
	}

	logs := buf.String()
	if logs == "" {
		t.Fatal("실패 로그가 없음 — 보안 규격 §4.1 의 실패 로거가 움직이지 않았다")
	}
	if !strings.Contains(logs, `"level":"warn"`) {
		t.Error("실패 로그가 warn 레벨이 아님")
	}
	if !strings.Contains(logs, `"failCount":3`) {
		t.Errorf("실패 로그에 연속 실패 수가 없음: %s", firstLine(logs))
	}
	if !strings.Contains(logs, `"lockSeconds":1`) {
		t.Errorf("실패 로그에 잠금 초가 없음: %s", firstLine(logs))
	}
	// 시크릿 금지 — 비밀번호 값이 어떤 필드에도 있으면 안 된다.
	if strings.Contains(logs, wrongPassword) || strings.Contains(logs, correctPassword) {
		t.Error("로그에 비밀번호 값이 싣음 — 보안 가이드 §4.1 위반")
	}
	if strings.Contains(strings.ToLower(logs), "password") {
		t.Error("로그에 password 라는 필드명이 있음")
	}
}

// firstLine 은 여러 줄 중 첫 줄만 돌려준다 (실패 메시지 길이 제한용).
func firstLine(s string) string {
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		return s[:i]
	}
	return s
}
