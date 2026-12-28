// 지시 26 테스트 — 알림 발행 연결.
// 커밋 성공 시 알림이 발행되는지 확인한다.

package ingesthandler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
)

// 가짜 Notifier — 발행 기록.
type fakeNotifier struct {
	publishes []publishCall
}

type publishCall struct {
	eventKey string
	level    string
	title    string
}

func (f *fakeNotifier) Publish(_ context.Context, eventKey, level, title string, _, _ *string, _ []byte, _ int) error {
	f.publishes = append(f.publishes, publishCall{eventKey: eventKey, level: level, title: title})
	return nil
}

// 인제스트 커밋 성공 → 알림 1건 (info, 제목 '인제스트 완료').
func TestCommitPublishesNotification(t *testing.T) {
	h, pool := setup(t)
	notif := &fakeNotifier{}
	h.SetNotifier(notif)

	bktID := seedBucket(t, pool)
	// 미리보기 준비된 잡 생성 — 기존 헬퍼 활용
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: gidFor(t, bktID, 1), Label: "테스트", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "test.md"},
	})

	// 커밋 요청
	req := httptest.NewRequest("POST", "/ingest/jobs/"+jobID+"/commit", nil)
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("jobId", jobID)
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
	rec := httptest.NewRecorder()
	h.CommitJob(rec, req)

	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 알림 발행 확인
	if len(notif.publishes) == 0 {
		t.Fatal("알림이 발행되지 않음")
	}
	first := notif.publishes[0]
	if first.level != "info" {
		t.Errorf("레벨 = %s, 기대 info", first.level)
	}
	if first.title != "인제스트 완료" {
		t.Errorf("제목 = %s, 기대 '인제스트 완료'", first.title)
	}
}

// 실패하는 Notifier — 오류를 돌려줘도 커밋은 성공해야 함.
type failingNotifier struct{}

func (f *failingNotifier) Publish(_ context.Context, _, _, _ string, _, _ *string, _ []byte, _ int) error {
	return context.DeadlineExceeded
}

// Notifier가 오류를 돌려줘도 커밋은 204이고 잡은 committed.
func TestCommitSucceedsEvenIfNotifierFails(t *testing.T) {
	h, pool := setup(t)
	failing := &failingNotifier{}
	h.SetNotifier(failing)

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

	// 커밋은 성공해야 함
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204 (Notifier 실패해도 성공)", rec.Code)
	}

	// 잡 상태 확인 — committed
	var state string
	pool.QueryRow(context.Background(), "SELECT state::text FROM ingest_job WHERE id = $1", jobID).Scan(&state)
	if state != "committed" {
		t.Errorf("잡 상태 = %s, 기대 committed", state)
	}
}
