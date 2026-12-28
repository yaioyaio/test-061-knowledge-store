// 지시 28 D-15 테스트 — 인제스트 커밋 성공 뒤 태그 재계산이 요청되는지 확인한다.
// 가짜 트리거로 호출 수를 확인한다.

package ingesthandler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/go-chi/chi/v5"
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

// 인제스트 커밋 성공 → 태그 재계산 트리거 1회 호출.
func TestCommitRequestsTagRecalculation(t *testing.T) {
	h, pool := setup(t)
	trigger := &fakeTagTrigger{}
	h.SetTagTrigger(trigger)

	bktID := seedBucket(t, pool)
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: gidFor(t, bktID, 1), Label: "테스트", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "test.md"},
	})

	req := httptest.NewRequest("POST", "/ingest/jobs/"+jobID+"/commit", nil)
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("jobId", jobID)
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
	rec := httptest.NewRecorder()
	h.CommitJob(rec, req)

	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 태그 재계산 트리거가 호출되었는지.
	if trigger.count() == 0 {
		t.Error("태그 재계산 트리거가 호출되지 않음")
	}
}
