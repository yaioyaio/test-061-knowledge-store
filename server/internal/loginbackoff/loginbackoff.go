// Package loginbackoff는 로그인 연속 실패 잠금을 세는 카운터다 (지시 100 D-86).
//
// 왜 필요한가: 보안 규격 §4.1 은 '무차별 대입 — 실패 횟수당 지연(지수 백오프)' 을
// 완화책으로 적고 있었으나 코드에는 무엇이 없었다(지시 99 실측: 로그인 실패 10연속이
// 전부 401 이고 지연 0초). 명세 §2.4 표에는 429 rate-limited 행이 있었다.
//
// 왜 sleep 이 아니라 429 인가: 연결을 붙잡고 기다리면 그 시간만큼 커넥션과 고루틴이
// 잡혀 있고, 클라이언트는 언제 다시 보내면 되는지 모른다. 429 로 답하면 명세 표의
// 429 행과 보안 규격의 지수 백오프를 한 번에 만족하고, Retry-After 로 언제 다시
// 보내면 되는지까지 알려준다. 상한이 60초라 본인도 오래 잠기지 않는다.
//
// 스코프: 단일 사용자 전제(명세 §1.3)이므로 전역 하나다 — 주소별로 나누지 않는다.
// 저장하지 않는다: 서버 메모리에만 두고 재기동하면 초기화된다(테이블을 만들지 않는
// 이유 — 잠금 상태가 남으면 재기동으로도 풀리지 않는다).
//
// 동시성: 임계 구역 하나로 보호한다. 잠긴 상태 확인과 횟수 증가는 하나의 임계
// 구역 안에서 일어나야 한다 — 아니면 같은 시각에 온 두 요청이 모두 '아직 안 잠겼다'
// 를 읽고 비밀번호를 둘 다 검사한다.
package loginbackoff

import (
	"math"
	"sync"
	"time"
)

// 잠금 규칙 상수 — 명세 §5.11 과 같은 값이다.
const (
	// Threshold는 잠금이 시작되는 연속 실패 수다. 이 수 '이상'이면 잠긴다.
	Threshold = 3
	// MaxLockSeconds는 잠금 시간 상한이다. 2^(n-3) 이 이 값을 넘으면 이 값으로 덮인다.
	MaxLockSeconds = 60
)

// Clock 은 지금 시각을 돌려준다. 테스트가 실제 시간을 기다리지 않도록 주입한다.
type Clock func() time.Time

// WallClock 은 실제 시각을 돌려주는 기본 시계다.
func WallClock() time.Time { return time.Now() }

// Counter 는 연속 실패 수와 잠금 만료 시각을 세는다.
//
// 제로 값은 쓸 수 없다 — New 로 만든다.
type Counter struct {
	mu       sync.Mutex
	clock    Clock
	failures int
	// lockedUntil 은 이 시각 이후로는 잠금이 풀린다. 제로 값이면 잠기지 않았다.
	lockedUntil time.Time
}

// New 는 카운터를 만든다. clock이 nil 이면 실제 시계를 쓴다.
func New(clock Clock) *Counter {
	if clock == nil {
		clock = WallClock
	}
	return &Counter{clock: clock}
}

// Outcome 은 한 번의 로그인이 잠금 규칙에서 어디에 섰는지를 알린다.
type Outcome struct {
	// Locked 이면 비밀번호를 검사하면 안 되고 429 로 답한다.
	Locked bool
	// RetryAfterSeconds 는 Retry-After 헤더 값이다(남은 초, 올림, 최소 1).
	// Locked 이 아닐 때 0이다.
	RetryAfterSeconds int
	// Failures 는 이 시도 '후'의 연속 실패 수다(잠금 중에는 변하지 않는다).
	Failures int
	// LockSeconds 는 이번 시도가 만들거나 이미 정해진 잠금 초다.
	// 잠금 중이면 남은 초, 잠금이 새로 걸렸으면 걸린 초, 아무 일도 없었으면 0이다.
	LockSeconds int
}

// BeforePassword는 비밀번호를 검사하기 '전에' 부른다.
//
// 잠겨 있으면 Locked=true 와 남은 초를 돌려주고 횟수를 늘리지 않는다
// — 잠긴 뒤의 시도가 잠금을 스스로 연장하면 방어가 공격수에게 연장 수단을
// 대신 열어주는 셈이 된다.
func (c *Counter) BeforePassword() Outcome {
	c.mu.Lock()
	defer c.mu.Unlock()

	now := c.clock()
	if c.lockedUntil.After(now) {
		remaining := c.lockedUntil.Sub(now)
		return Outcome{
			Locked:            true,
			RetryAfterSeconds: ceilSeconds(remaining),
			Failures:          c.failures,
			LockSeconds:       ceilSeconds(remaining),
		}
	}
	// 만료된 잠금은 여기서 정리한다 — 다음 실패가 새 잠금을 계산할 때
	// 이전 만료 시각에 얹히지 않게 한다.
	c.lockedUntil = time.Time{}
	return Outcome{Failures: c.failures}
}

// RecordFailure는 비밀번호 대조 실패를 기록한다.
//
// 잠금이 새로 걸리면 그 초를 Outcome 으로 돌려준다(로그에 싣는 값).
// 이미 잠겨 있는 동안의 호출은 횟수를 늘리지 않는다 — 호출자가 BeforePassword 로
// 걸러주지만, 걸러주지 않는 경로가 생기해도 연장되지 않게 여기서도 막는다.
func (c *Counter) RecordFailure() Outcome {
	c.mu.Lock()
	defer c.mu.Unlock()

	now := c.clock()
	if c.lockedUntil.After(now) {
		remaining := ceilSeconds(c.lockedUntil.Sub(now))
		return Outcome{
			Locked:            true,
			RetryAfterSeconds: remaining,
			Failures:          c.failures,
			LockSeconds:       remaining,
		}
	}

	c.failures++
	c.lockedUntil = time.Time{}

	// 문턱 미만이면 잠기지 않는다.
	if c.failures < Threshold {
		return Outcome{Failures: c.failures}
	}

	secs := lockSeconds(c.failures)
	c.lockedUntil = now.Add(time.Duration(secs) * time.Second)
	return Outcome{
		Locked:            true,
		RetryAfterSeconds: secs,
		Failures:          c.failures,
		LockSeconds:       secs,
	}
}

// RecordSuccess는 로그인 성공을 기록한다 — 연속 실패 수를 0으로 되돌린다.
// 잠긴 뒤 성공하는 경로가 있으면 잠금도 함께 푼다(명세 §5.11: 성공하면 0으로).
func (c *Counter) RecordSuccess() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.failures = 0
	c.lockedUntil = time.Time{}
}

// Failures 는 현재 연속 실패 수를 돌려준다(검사·진단용).
func (c *Counter) Failures() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.failures
}

// lockSeconds 는 연속 실패 n 에 대한 잠금 초를 계산한다: 2^(n-Threshold), 상한 MaxLockSeconds.
//
// 지수 계산이 오버플로 나면(매우 큰 n) 상한으로 덮인다 — time.Duration 에
// 담을 수 없는 값이 나면 잠금이 '즉시'나 '영원'이 되어버린다.
func lockSeconds(n int) int {
	steps := n - Threshold
	if steps < 0 {
		steps = 0
	}
	// 30 이상은 이미 상한을 넘는다 — math.Pow 로 계산하지 않고 바로 상한을 쓴다.
	if steps >= 30 {
		return MaxLockSeconds
	}
	pow := math.Pow(2, float64(steps))
	if pow >= float64(MaxLockSeconds) {
		return MaxLockSeconds
	}
	return int(pow)
}

// ceilSeconds 는 초 단위로 올림한다. 최소 1 — 남은 시간이 0.4초여도
// 클라이언트는 '즉시 재시도'로 읽고 또 잠긴다.
func ceilSeconds(d time.Duration) int {
	secs := int(math.Ceil(d.Seconds()))
	if secs < 1 {
		return 1
	}
	return secs
}
