// 지시 100 D-86 — 로그인 연속 실패 잠금 단위 테스트 (명세 §5.11).
//
// 시계는 주입한다: 테스트가 실제 60초를 기다리지 않는다. 가짜 시계는
// advance 로 앞으로 당기고, 그 사이 발생한 잠금 만료 시각과 대조한다.
//
// 검증하는 것은 규칙이다 — 몇 번째 실패에서 잠기는지, 잠금이 몇 초인지,
// 상한이 먹히는지, 잠금 중 시도가 횟수를 늘리지 않는지, 성공이 0으로
// 되돌리는지. 임계 구역 동시성은 따로 검증한다(-race).
package loginbackoff

import (
	"sync"
	"testing"
	"time"
)

// fakeClock 은 테스트가 당기는 시계다.
type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func newFakeClock() *fakeClock {
	return &fakeClock{t: time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)}
}

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

// Advance 는 시계를 n초 앞으로 옮긴다.
func (c *fakeClock) Advance(n int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(time.Duration(n) * time.Second)
}

func (c *fakeClock) Clock() Clock { return c.Now }

// 잠금 문턱 전까지는 401 — 실패 1·2회는 잠기지 않는다.
func TestFirstTwoFailuresDoNotLock(t *testing.T) {
	clock := newFakeClock()
	c := New(clock.Clock())

	for i := 1; i <= 2; i++ {
		out := c.RecordFailure()
		if out.Locked {
			t.Fatalf("%d회째 실패에서 잠김 — 문턱은 %d회부터다", i, Threshold)
		}
		if out.Failures != i {
			t.Errorf("%d회째 실패 뒤 카운트 = %d, 기대 %d", i, out.Failures, i)
		}
	}
	// 잠기지 않았으므로 비밀번호를 검사해도 된다.
	if out := c.BeforePassword(); out.Locked {
		t.Error("문턱 미만에서 잠김 보고 — 비밀번호 검사를 막으면 로그인을 할 수 없다")
	}
}

// 3회째 실패부터 잠기고 Retry-After 는 1초다.
func TestThirdFailureLocksOneSecond(t *testing.T) {
	clock := newFakeClock()
	c := New(clock.Clock())

	c.RecordFailure()
	c.RecordFailure()
	out := c.RecordFailure()

	if !out.Locked {
		t.Fatal("3회째 실패에서 잠기지 않음")
	}
	if out.RetryAfterSeconds != 1 {
		t.Errorf("Retry-After = %d, 기대 1 (2^(3-3) = 1)", out.RetryAfterSeconds)
	}
	if out.Failures != 3 {
		t.Errorf("카운트 = %d, 기대 3", out.Failures)
	}
}

// 잠금 시간이 지수이고 상한 60초에서 멈춘다.
func TestLockGrowsExponentiallyAndCaps(t *testing.T) {
	clock := newFakeClock()
	c := New(clock.Clock())

	// 기대값: 실패 3·4·5·6·7회 → 잠금 1·2·4·8·16초, 그다음이 32·60(상한).
	want := []int{1, 2, 4, 8, 16, 32, 60, 60, 60}

	// 첫 잠금(3회)까지 소비한다.
	c.RecordFailure()
	c.RecordFailure()

	for i, w := range want {
		var out Outcome
		if i == 0 {
			out = c.RecordFailure() // 3회째
		} else {
			// 이전 잠금이 풀린 뒤 다시 실패해야 새 잠금이 계산된다.
			clock.Advance(w + 1)
			if l := c.BeforePassword(); l.Locked {
				t.Fatalf("%d단계에서 아직 잠김 — 가짜 시계가 못 옮긴 것 아닌가", i+1)
			}
			out = c.RecordFailure()
		}
		if !out.Locked {
			t.Fatalf("%d단계에서 잠기지 않음", i+1)
		}
		if out.LockSeconds != w {
			t.Errorf("%d단계 잠금 = %d초, 기대 %d초", i+1, out.LockSeconds, w)
		}
	}
}

// 잠금 중에는 맞는 비밀번호도 429이고 카운트가 늘지 않는다.
func TestLockedRejectsEvenCorrectPasswordWithoutCountingUp(t *testing.T) {
	clock := newFakeClock()
	c := New(clock.Clock())

	// 3회로 잠근다.
	c.RecordFailure()
	c.RecordFailure()
	c.RecordFailure()

	before := c.Failures()
	out := c.BeforePassword()
	if !out.Locked {
		t.Fatal("잠겨 있어야 하는데 안 잠김")
	}
	if out.Failures != before {
		t.Errorf("잠금 중 카운트 변화 = %d → %d, 그대로여야 한다", before, out.Failures)
	}
	// 잠금 중 RecordFailure 를 불러도 늘지 않는다 (호출자가 걸러주지 않는 경로 방어).
	out2 := c.RecordFailure()
	if !out2.Locked {
		t.Fatal("잠금 중 RecordFailure 가 잠김을 보고하지 않음")
	}
	if c.Failures() != before {
		t.Errorf("잠금 중 시도가 카운트를 늘림: %d → %d", before, c.Failures())
	}
}

// 잠금이 풀린 뒤 맞는 비밀번호로 성공하면 카운트가 0이 되고,
// 그다음 실패는 다시 1부터 세는다.
func TestSuccessResetsAndNextFailureStartsOver(t *testing.T) {
	clock := newFakeClock()
	c := New(clock.Clock())

	c.RecordFailure()
	c.RecordFailure()
	c.RecordFailure() // 잠김

	clock.Advance(61) // 잠금 만료
	if l := c.BeforePassword(); l.Locked {
		t.Fatal("잠금이 풀리지 않음")
	}
	c.RecordSuccess()

	if got := c.Failures(); got != 0 {
		t.Fatalf("성공 후 카운트 = %d, 기대 0", got)
	}
	// 다시 실패 — 1회째부터 다시 세므로 바로 잠기지 않는다.
	out := c.RecordFailure()
	if out.Locked {
		t.Error("리셋 뒤 첫 실패에서 잠김 — 카운트가 0으로 돌아가지 않았나")
	}
	if out.Failures != 1 {
		t.Errorf("리셋 뒤 첫 실패 카운트 = %d, 기대 1", out.Failures)
	}
}

// Retry-After 는 올림이고 최소 1이다.
func TestRetryAfterIsCeiledAndAtLeastOne(t *testing.T) {
	clock := newFakeClock()
	c := New(clock.Clock())

	c.RecordFailure()
	c.RecordFailure()
	c.RecordFailure() // 잠금 1초

	// 남은 시간이 1초 미만으로 남아도 최소 1 — 클라이언트가 '즉시 재시도'로
	// 읽고 또 잠기는 것을 막는다.
	clock.Advance(0)
	out := c.BeforePassword()
	if !out.Locked {
		t.Fatal("잠겨 있어야 한다")
	}
	if out.RetryAfterSeconds < 1 {
		t.Errorf("Retry-After = %d, 최소 1이어야 한다", out.RetryAfterSeconds)
	}
}

// 큰 값으로 계산해도 상한을 넘지 않는다 (오버플로 방어).
func TestLockSecondsNeverOverflows(t *testing.T) {
	clock := newFakeClock()
	c := New(clock.Clock())

	for i := 0; i < 200; i++ {
		if got := lockSeconds(i + 1); got > MaxLockSeconds {
			t.Fatalf("실패 %d회의 잠금 = %d초, 상한 %d초를 넘었다", i+1, got, MaxLockSeconds)
		}
	}
	// 실제로 매우 크게 만들어 본다 — 잠금이 '영원'이 되면 안 된다.
	c.failures = 1000
	out := c.RecordFailure()
	if out.LockSeconds > MaxLockSeconds {
		t.Errorf("매우 큰 실패 수의 잠금 = %d초, 상한 %d초", out.LockSeconds, MaxLockSeconds)
	}
	if out.LockSeconds < 1 {
		t.Errorf("잠금이 0초 — 즉시 풀린다: %d", out.LockSeconds)
	}
}

// 지시 100 (나) — 동시 요청에 안전해야 한다. go test -race 로 확인한다.
func TestConcurrentFailuresDoNotRace(t *testing.T) {
	clock := newFakeClock()
	c := New(clock.Clock())

	const n = 40
	var wg sync.WaitGroup
	locked := make([]bool, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			if c.BeforePassword().Locked {
				locked[idx] = true
				return
			}
			locked[idx] = c.RecordFailure().Locked
		}(i)
	}
	wg.Wait()

	// 카운트는 요청 수를 넘지 않는다 — 같은 요청이 둘 이상 세지 않았다면
	// 적을 수도 있지만, 늘 넘지는 않아야 한다.
	if got := c.Failures(); got > n {
		t.Errorf("카운트 = %d, 요청 수 %d를 넘었다", got, n)
	}
	// 잠긴 뒤에는 남은 시도가 잠김을 봐야 한다 (일관성).
	sawLocked := false
	for _, l := range locked {
		if l {
			sawLocked = true
		}
	}
	if !sawLocked {
		t.Error("40회 동시 실패 중 한 번도 잠김을 보지 않음 — 카운트가 사라졌나")
	}
}

// BeforePassword 는 만료된 잠금을 정리한다.
func TestExpiredLockIsCleared(t *testing.T) {
	clock := newFakeClock()
	c := New(clock.Clock())

	c.RecordFailure()
	c.RecordFailure()
	c.RecordFailure() // 잠금 1초

	clock.Advance(5)
	if l := c.BeforePassword(); l.Locked {
		t.Fatal("만료된 잠금이 여전히 유효")
	}
	// 정리가 일어났는지: 다음 실패의 잠금이 이전 만료 시각에 얹히지 않는다.
	out := c.RecordFailure() // 4회째 → 2초
	if out.LockSeconds != 2 {
		t.Errorf("4회째 잠금 = %d초, 기대 2초", out.LockSeconds)
	}
}
