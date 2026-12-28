// 지시 26 테스트 — 실행기 알림 발행.
// 인제스트 실패 시 알림이 발행되는지 확인한다.

package ingestrunner

import (
	"context"
	"sync"
	"testing"
)

// 가짜 Notifier — 발행 기록 (레이스 세이프).
type fakeNotifier struct {
	mu        sync.Mutex
	publishes []publishCall
}

type publishCall struct {
	eventKey string
	level    string
	title    string
	body     *string
}

func (f *fakeNotifier) Publish(_ context.Context, eventKey, level, title string, body, _ *string, _ []byte, _ int) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.publishes = append(f.publishes, publishCall{eventKey: eventKey, level: level, title: title, body: body})
	return nil
}

// publishesSafe는 발행 기록을 락 잡고 반환한다.
func (f *fakeNotifier) publishesSafe() []publishCall {
	f.mu.Lock()
	defer f.mu.Unlock()
	result := make([]publishCall, len(f.publishes))
	copy(result, f.publishes)
	return result
}

// 실행기 알림 발행 테스트는 프로세스 실행이 필요하므로 단위 테스트로 검증한다.
// publishFailedNotification 메서드를 직접 호출해서 확인.
func TestPublishFailedNotification(t *testing.T) {
	notif := &fakeNotifier{}
	runner := &ExecRunner{
		notifier:  notif,
		retention: 30,
		log:       nil, // 로그 없이 테스트
	}

	runner.publishFailedNotification(context.Background(), "job-TEST123", "워커 종료 코드 1")

	publishes := notif.publishesSafe()
	if len(publishes) == 0 {
		t.Fatal("알림이 발행되지 않음")
	}
	first := publishes[0]
	if first.level != "action-required" {
		t.Errorf("레벨 = %s, 기대 action-required", first.level)
	}
	if first.title != "인제스트 실패" {
		t.Errorf("제목 = %s, 기대 '인제스트 실패'", first.title)
	}
	if first.eventKey != "ingest.failed:job-TEST123" {
		t.Errorf("eventKey = %s, 기대 'ingest.failed:job-TEST123'", first.eventKey)
	}
}

// Notifier가 nil이면 발행하지 않는다.
func TestPublishFailedNotificationNilNotifier(t *testing.T) {
	runner := &ExecRunner{
		notifier: nil, // nil
		log:      nil,
	}

	// nil이면 패닉 없이 리턴해야 함
	runner.publishFailedNotification(context.Background(), "job-TEST", "에러")
	// 여기까지 오면 통과
}
