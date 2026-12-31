// 지시 41 D-33 테스트 — 선택 적재 (POST /ingest/jobs/{jobId}/commit의 excludedGids).
// 검증: 본문 없음 = 전체 적재 / 일부 제외 시 노드·검수 큐 감소 / 미리보기에 없는 gid → 422 /
// 형식 어긋남 → 422 / 전부 제외 → 422 / 제외 기록이 미리보기 JSON에 남는다.
package ingesthandler

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

// T-S1: 본문 없음 = 전체 적재 (기존 동작 유지) — 3개 노드 전부 적재.
func TestCommitNoBodyLoadsAll(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: gidFor(t, bktID, 1), Label: "노드1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "a.md"},
		{GID: gidFor(t, bktID, 2), Label: "노드2", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.85, Source: "a.md"},
		{GID: gidFor(t, bktID, 3), Label: "노드3", Type: "Concept", ConfidenceTag: "AMBIGUOUS", Confidence: 0.4, Source: "a.md"},
	})

	// 본문 없는 커밋 — 기존과 같이 전체 적재.
	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}
	if len(writer.calls) != 1 || len(writer.calls[0].nodes) != 3 {
		t.Fatalf("적재 노드 수 = %v, 기대 3 (전체)", writer.calls)
	}
}

// T-S2: 일부 제외 — 그래프 노드 수·검수 큐 수가 제외분만큼 적다.
func TestCommitExcludedGidsSkipNodesAndReview(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	gid1 := gidFor(t, bktID, 1)
	gid2 := gidFor(t, bktID, 2)
	gid3 := gidFor(t, bktID, 3)
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: gid1, Label: "노드1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "a.md"},
		{GID: gid2, Label: "노드2", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.85, Source: "a.md"},
		{GID: gid3, Label: "노드3", Type: "Concept", ConfidenceTag: "AMBIGUOUS", Confidence: 0.4, Source: "a.md"},
	})

	// 노드1·노드2 제외 — 남은 건 노드3(AMBIGUOUS)뿐이라 검수 큐도 0건이 된다.
	body := `{"excludedGids":["` + gid1 + `","` + gid2 + `"]}`
	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, body)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 그래프에는 남은 노드 1개만.
	if len(writer.calls) != 1 || len(writer.calls[0].nodes) != 1 {
		t.Fatalf("적재 노드 수 = %d, 기대 1 (2개 제외)", len(writer.calls[0].nodes))
	}
	if writer.calls[0].nodes[0].GID != gid3 {
		t.Fatalf("적재된 노드 = %s, 기대 %s", writer.calls[0].nodes[0].GID, gid3)
	}

	// 검수 큐 — 제외한 AMBIGUOUS가 아니라 남은 것만. 노드3(AMBIGUOUS)은 포함이라 1건.
	var reviewCount int
	if err := pool.QueryRow(context.Background(),
		"SELECT count(*) FROM review_item WHERE bucket_id = $1", bktID).Scan(&reviewCount); err != nil {
		t.Fatalf("검수 큐 조회 실패: %v", err)
	}
	if reviewCount != 1 {
		t.Fatalf("검수 큐 건수 = %d, 기대 1 (남은 AMBIGUOUS 노드3만)", reviewCount)
	}
}

// T-S3: AMBIGUOUS 노드를 남기면 검수 큐에 들어간다 (제외와 무관한 기존 규칙 유지).
func TestCommitExcludedGidsKeepsReviewForIncluded(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	gid1 := gidFor(t, bktID, 1)
	gid3 := gidFor(t, bktID, 3)
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: gid1, Label: "노드1", Type: "Concept", ConfidenceTag: "AMBIGUOUS", Confidence: 0.4, Source: "a.md"},
		{GID: gid3, Label: "노드3", Type: "Concept", ConfidenceTag: "AMBIGUOUS", Confidence: 0.5, Source: "a.md"},
	})

	// 노드1만 제외 — 노드3의 검수 큐 항목은 남아야 한다.
	body := `{"excludedGids":["` + gid1 + `"]}`
	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, body)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}

	var targetGID string
	err := pool.QueryRow(context.Background(),
		"SELECT target_gid FROM review_item WHERE bucket_id = $1", bktID).Scan(&targetGID)
	if err != nil {
		t.Fatalf("검수 큐 조회 실패: %v", err)
	}
	if targetGID != gid3 {
		t.Fatalf("검수 큐 target_gid = %s, 기대 %s", targetGID, gid3)
	}
}

// T-S4: 미리보기에 없는 gid 제외 → 422, 아무것도 쓰지 않음.
func TestCommitExcludedUnknownGidIs422(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	gid1 := gidFor(t, bktID, 1)
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: gid1, Label: "노드1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "a.md"},
	})

	// 미리보기에 없는 유효 형식의 gid — 422.
	body := `{"excludedGids":["ws-test:` + bktID + `:node-DOESNOTEXIST000000000"]}`
	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, body)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("커밋 상태 = %d, 기대 422", rec.Code)
	}
	if len(writer.calls) != 0 {
		t.Fatalf("UpsertNodes 호출 = %d, 기대 0 (쓰기 없음)", len(writer.calls))
	}
	// 잡은 아직 preview_ready — 쓰지 않았음을 DB로 확인.
	var state string
	if err := pool.QueryRow(context.Background(),
		"SELECT state::text FROM ingest_job WHERE id = $1", jobID).Scan(&state); err != nil {
		t.Fatalf("잡 상태 조회 실패: %v", err)
	}
	if state != "preview_ready" {
		t.Fatalf("잡 상태 = %s, 기대 preview_ready (쓰기 없음)", state)
	}
}

// T-S5: 형식 어긋남(2마디 gid) → 422, 아무것도 쓰지 않음.
func TestCommitExcludedBadShapeGidIs422(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	gid1 := gidFor(t, bktID, 1)
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: gid1, Label: "노드1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "a.md"},
	})

	body := `{"excludedGids":["ws-test:node-01H2ZK8S4X0000000000000000"]}`
	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, body)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("커밋 상태 = %d, 기대 422", rec.Code)
	}
	if len(writer.calls) != 0 {
		t.Fatalf("UpsertNodes 호출 = %d, 기대 0 (쓰기 없음)", len(writer.calls))
	}
}

// T-S6: 전부 제외 → 422, 아무것도 쓰지 않음.
func TestCommitExcludedAllIs422(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	gid1 := gidFor(t, bktID, 1)
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: gid1, Label: "노드1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "a.md"},
	})

	body := `{"excludedGids":["` + gid1 + `"]}`
	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, body)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("커밋 상태 = %d, 기대 422", rec.Code)
	}
	if len(writer.calls) != 0 {
		t.Fatalf("UpsertNodes 호출 = %d, 기대 0 (전부 제외는 쓰기 없음)", len(writer.calls))
	}
}

// T-S7: 제외 기록이 미리보기 JSON의 excludedGids에 남는다 (재구축의 근거).
// 중복은 무시(같은 gid 두 번) — 저장 목록은 중복 없는 실제 제외분.
func TestCommitRecordsExcludedGidsInPreview(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	gid1 := gidFor(t, bktID, 1)
	gid2 := gidFor(t, bktID, 2)
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: gid1, Label: "노드1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "a.md"},
		{GID: gid2, Label: "노드2", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.85, Source: "a.md"},
	})

	// 중복 포함 제외 — 중복은 무시, 실제 제외분만 저장돼야 한다.
	body := `{"excludedGids":["` + gid1 + `","` + gid1 + `"]}`
	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, body)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 미리보기 JSON에서 excludedGids 확인 — 중복 없는 목록.
	var previewRaw []byte
	if err := pool.QueryRow(context.Background(),
		"SELECT preview FROM ingest_job WHERE id = $1", jobID).Scan(&previewRaw); err != nil {
		t.Fatalf("미리보기 조회 실패: %v", err)
	}
	var stored struct {
		Nodes        []previewNode `json:"nodes"`
		ExcludedGids []string      `json:"excludedGids"`
	}
	if err := json.Unmarshal(previewRaw, &stored); err != nil {
		t.Fatalf("미리보기 파싱 실패: %v", err)
	}
	if len(stored.ExcludedGids) != 1 || stored.ExcludedGids[0] != gid1 {
		t.Fatalf("저장된 excludedGids = %v, 기대 [%s] (중복 무시)", stored.ExcludedGids, gid1)
	}
	// 노드 목록은 그대로 유지 (제외는 기록일 뿐, 미리보기는 원본 보존).
	if len(stored.Nodes) != 2 {
		t.Fatalf("미리보기 노드 수 = %d, 기대 2 (원본 보존)", len(stored.Nodes))
	}
}

// T-S8: 빈 배열 = 전체 적재 (본문 없음과 동일).
func TestCommitEmptyExcludedListLoadsAll(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: gidFor(t, bktID, 1), Label: "노드1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "a.md"},
	})

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, `{"excludedGids":[]}`)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}
	if len(writer.calls) != 1 || len(writer.calls[0].nodes) != 1 {
		t.Fatalf("적재 노드 수 = %v, 기대 1 (빈 배열 = 전체 적재)", writer.calls)
	}
}

// 빈 줄 방지 — 미사용 import 정리용.
var _ = strings.TrimSpace

// 지시 432 (D3) 시험 — 미리보기 노드가 0건인 묶음의 적재(커밋)는 422이고
// 아무것도 쓰지 않는다 ( UpsertNodes 호출 없음, 잡 상태 preview_ready 유지).
func TestCommitZeroNodesIs422(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	// 노드 0건 미리보기 — 빈 배열.
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{})

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("커밋 상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}
	var p struct {
		Type   string `json:"type"`
		Status int    `json:"status"`
		Detail string `json:"detail"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatalf("오류 본문 파싱 실패: %v", err)
	}
	if p.Detail != "적재할 노드가 없습니다. 파일 내용이나 추출 설정을 확인하세요." {
		t.Errorf("세부 내용 = %q, 기대 «적재할 노드가 없습니다. 파일 내용이나 추출 설정을 확인하세요.»", p.Detail)
	}
	if len(writer.calls) != 0 {
		t.Fatalf("UpsertNodes 호출 = %d, 기대 0 (0건은 쓰기 없음)", len(writer.calls))
	}
	// 잡 상태 — 거부됐으므로 그대로 preview_ready (다시 시도 가능).
	var state string
	if err := pool.QueryRow(context.Background(),
		"SELECT state::text FROM ingest_job WHERE id = $1", jobID).Scan(&state); err != nil {
		t.Fatalf("잡 상태 조회 실패: %v", err)
	}
	if state != "preview_ready" {
		t.Errorf("잡 상태 = %s, 기대 preview_ready (거부는 아무것도 바꾸지 않는다)", state)
	}
}
