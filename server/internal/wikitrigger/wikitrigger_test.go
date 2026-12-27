// wikitrigger 테스트 (지시 12-B).
package wikitrigger

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// fakeRegen은 테스트용 재생성 구현체다.
type fakeRegen struct {
	mu        sync.Mutex
	calls     []string
	err       error
	delay     time.Duration
	callCount int32
}

func (f *fakeRegen) GenerateForBucket(ctx context.Context, bucketID string) (int, []string, error) {
	atomic.AddInt32(&f.callCount, 1)
	if f.delay > 0 {
		select {
		case <-time.After(f.delay):
		case <-ctx.Done():
			return 0, nil, ctx.Err()
		}
	}
	f.mu.Lock()
	f.calls = append(f.calls, bucketID)
	f.mu.Unlock()
	if f.err != nil {
		return 0, nil, f.err
	}
	return 1, []string{"page"}, nil
}

func testLogger() *logging.Logger {
	return logging.New()
}

// TestRequestMergesConsecutiveRequests는 연속 3회 요청이 실행 2회 이하로 합쳐지는지 확인한다 (조건 c).
func TestRequestMergesConsecutiveRequests(t *testing.T) {
	regen := &fakeRegen{delay: 50 * time.Millisecond}
	trigger := New(regen, testLogger(), context.Background())
	defer trigger.Shutdown()

	// 3회 연속 요청 — 실행 중 플래그 + 대기 1건으로 합쳐야 함
	trigger.Request("bkt-1")
	trigger.Request("bkt-1")
	trigger.Request("bkt-1")

	// 완료 대기
	trigger.Wait()

	// 실행 횟수 확인 — 최대 2회 (첫 실행 + 대기 1회 재실행)
	count := atomic.LoadInt32(&regen.callCount)
	if count > 2 {
		t.Errorf("실행 횟수 = %d, 기대 2 이하 (병합 실패)", count)
	}
	if count == 0 {
		t.Error("실행 횟수 = 0 — 아무것도 실행되지 않음")
	}
}

// TestRequestFailureDoesNotAffectOriginal는 재생성 실패가 원 요청에 영향 없는지 확인한다 (조건 b).
func TestRequestFailureDoesNotAffectOriginal(t *testing.T) {
	regen := &fakeRegen{err: context.DeadlineExceeded}
	trigger := New(regen, testLogger(), context.Background())
	defer trigger.Shutdown()

	// 요청 — 실패하지만 패닉이나 블로킹 없어야 함
	trigger.Request("bkt-2")

	// 완료 대기 — 패닉 없으면 성공
	trigger.Wait()

	// 실행됐는지 확인
	count := atomic.LoadInt32(&regen.callCount)
	if count != 1 {
		t.Errorf("실행 횟수 = %d, 기대 1", count)
	}
}

// TestShutdownWaitsForPending는 종료 시 진행 중 작업을 기다리는지 확인한다 (조건 d).
func TestShutdownWaitsForPending(t *testing.T) {
	regen := &fakeRegen{delay: 100 * time.Millisecond}
	trigger := New(regen, testLogger(), context.Background())

	// 요청 직후 종료 — 대기가 있어야 함
	trigger.Request("bkt-3")

	// Shutdown이 완료될 때까지 대기 — 고루틴 누수 없어야 함
	done := make(chan struct{})
	go func() {
		trigger.Shutdown()
		close(done)
	}()

	select {
	case <-done:
		// 정상 완료
	case <-time.After(2 * time.Second):
		t.Fatal("Shutdown이 2초 내 완료되지 않음 — 고루틴 누수 의심")
	}

	// 실행 확인
	count := atomic.LoadInt32(&regen.callCount)
	if count == 0 {
		t.Error("Shutdown 전에 실행되지 않음")
	}
}

// TestDifferentBucketsRunIndependently는 서로 다른 버킷은 독립 실행되는지 확인한다.
func TestDifferentBucketsRunIndependently(t *testing.T) {
	regen := &fakeRegen{}
	trigger := New(regen, testLogger(), context.Background())
	defer trigger.Shutdown()

	// 서로 다른 버킷 2개 요청
	trigger.Request("bkt-a")
	trigger.Request("bkt-b")

	trigger.Wait()

	// 두 버킷 모두 실행됐는지
	regen.mu.Lock()
	calls := regen.calls
	regen.mu.Unlock()

	if len(calls) < 2 {
		t.Errorf("실행된 버킷 수 = %d, 기대 2 이상", len(calls))
	}
}

// TestContextCancellation은 서버 수명 컨텍스트 취소 시 작업이 중단되는지 확인한다 (조건 e).
func TestContextCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	regen := &fakeRegen{delay: 200 * time.Millisecond}
	trigger := New(regen, testLogger(), ctx)

	// 요청
	trigger.Request("bkt-4")

	// 즉시 취소 — 작업이 중단돼야 함
	cancel()

	// Shutdown — 컨텍스트 취소됐으므로 빨리 끝나야 함
	done := make(chan struct{})
	go func() {
		trigger.Shutdown()
		close(done)
	}()

	select {
	case <-done:
		// 정상
	case <-time.After(1 * time.Second):
		t.Fatal("컨텍스트 취소 후 Shutdown이 1초 내 완료되지 않음")
	}
}
