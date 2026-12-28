// 지시 28 D-15 테스트 — 검수 판정 성공 뒤 태그 재계산이 요청되는지 확인한다.
// 가짜 트리거로 호출 수를 확인한다.

package reviewhandler

import (
	"sync"
	"testing"
)

// 가짜 태그 트리거 — 호출 수 기록. 뮤텍스로 보호 (고루틴에서 호출될 수 있음).
type fakeTagTrigger struct {
	mu       sync.Mutex
	requests int
}

func (f *fakeTagTrigger) Request() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.requests++
}

func (f *fakeTagTrigger) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.requests
}

// 검수 승인 성공 → 태그 재계산 트리거 1회 호출.
func TestApproveRequestsTagRecalculation(t *testing.T) {
	h, pool := setup(t)
	trigger := &fakeTagTrigger{}
	h.SetTagTrigger(trigger)

	bktID := seedBucket(t, pool)
	gid := "ws01:" + bktID + ":review-tag-trigger"
	seedItem(t, pool, bktID, gid)

	rec := do(t, h, "POST", "/review/items/"+gid+"/approve", gid, "")
	if rec.Code != 200 {
		t.Fatalf("승인 상태 = %d, 기대 200 (본문: %s)", rec.Code, rec.Body.String())
	}

	if trigger.count() == 0 {
		t.Error("태그 재계산 트리거가 호출되지 않음")
	}
}
