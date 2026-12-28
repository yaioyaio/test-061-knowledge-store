// 지시 43 (A) D-35 테스트 — 재인제스트 중복 해소.
// 시나리오: 같은 미리보기를 가진 저장소 잡 두 개를 차례로 커밋해도 그래프
// 노드 수·간선 수 불변(결정적 gid + MERGE 멱등) / 승인으로 바뀐 신뢰도 표기가
// 재커밋 뒤 유지(UpsertNodes가 기존 노드의 confidenceTag를 되돌리지 않음).
// 실제 함수·핸들러·스토어를 부르고, 테스트 DB는 잔여물을 남기지 않는다.

package ingesthandler

import (
	"context"
	"net/http"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/storesvc"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// 지시 43 D-35: 같은 미리보기를 가진 저장소 잡 두 개를 차례로 커밋해도
// 그래프 노드 수·간선 수 불변 — 결정적 gid가 중복을 막는다.
func TestReingestSamePreviewKeepsGraphCounts(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	// 실제 스토어 매니저 사용.
	dir := t.TempDir()
	mgr := graphstore.NewStoreManager(dir, 10*1000000000)
	storeSvc := storesvc.New(pool, dir, "relate")
	h.SetGraphWriter(&graphWriterAdapter{mgr: mgr})
	h.SetStoreLoader(NewStoreLoaderAdapter(storeSvc, dir, func(b string) string {
		return filepath.Join(dir, b+".rl")
	}))

	// 결정적 gid — 지시 43 D-35 형식 (같은 원래 id는 같은 gid).
	gidA := gidFor(t, bktID, 1)
	gidB := gidFor(t, bktID, 2)
	previewJSON := `{"nodes":[
	  {"gid":"` + gidA + `","label":"심볼A","type":"Function","confidenceTag":"EXTRACTED","confidence":0.9,"source":"repo/src/a.ts"},
	  {"gid":"` + gidB + `","label":"심볼B","type":"Class","confidenceTag":"EXTRACTED","confidence":0.9,"source":"repo/src/b.ts"}
	],"edges":[
	  {"srcGid":"` + gidA + `","dstGid":"` + gidB + `","edgeType":"CALLS","confidenceTag":"EXTRACTED","confidence":0.9,"source":"repo/src/a.ts"}
	]}`

	// 같은 미리보기를 가진 저장소 잡 두 개를 만든다.
	var jobIDs []string
	for i := 0; i < 2; i++ {
		jobID := "job-" + ulid.New()
		if _, err := pool.Exec(context.Background(),
			"INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, preview) "+
				"VALUES ($1, $2, 'repository', 'preview_ready'::job_state, 'repo', $3::jsonb)",
			jobID, bktID, previewJSON); err != nil {
			t.Fatalf("테스트 잡 생성 실패: %v", err)
		}
		jobIDs = append(jobIDs, jobID)
	}
	t.Cleanup(func() {
		for _, id := range jobIDs {
			_, _ = pool.Exec(context.Background(), "DELETE FROM ingest_job WHERE id = $1", id)
		}
		_, _ = pool.Exec(context.Background(), "DELETE FROM review_item WHERE bucket_id = $1", bktID)
	})

	// 두 잡을 차례로 커밋.
	for _, jobID := range jobIDs {
		rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
		if rec.Code != http.StatusNoContent {
			t.Fatalf("커밋 상태 = %d, 기대 204 (본문: %s)", rec.Code, rec.Body.String())
		}
	}

	// 그래프 노드 수·간선 수 불변 — 노드 2, 간선 1.
	stats, err := mgr.GetStats(context.Background(), bktID)
	if err != nil {
		t.Fatalf("GetStats 실패: %v", err)
	}
	if stats.NodeCount != 2 {
		t.Errorf("노드 수 = %d, 기대 2 (재인제스트 중복이면 4)", stats.NodeCount)
	}
	if stats.RelCount != 1 {
		t.Errorf("간선 수 = %d, 기대 1 (재인제스트 중복이면 2)", stats.RelCount)
	}
}

// 지시 43 D-35: 승인으로 바뀐 신뢰도 표기가 재커밋 뒤 유지된다 —
// UpsertNodes가 기존 노드의 confidenceTag·confidence를 되돌리면 안 된다.
func TestRecommitKeepsPromotedConfidenceTag(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	dir := t.TempDir()
	mgr := graphstore.NewStoreManager(dir, 10*1000000000)
	storeSvc := storesvc.New(pool, dir, "relate")
	h.SetGraphWriter(&graphWriterAdapter{mgr: mgr})
	h.SetStoreLoader(NewStoreLoaderAdapter(storeSvc, dir, func(b string) string {
		return filepath.Join(dir, b+".rl")
	}))

	gid := gidFor(t, bktID, 1)
	previewJSON := `{"nodes":[
	  {"gid":"` + gid + `","label":"심볼A","type":"Function","confidenceTag":"AMBIGUOUS","confidence":0.4,"source":"repo/src/a.ts"}
	]}`

	jobID := "job-" + ulid.New()
	if _, err := pool.Exec(context.Background(),
		"INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, preview) "+
			"VALUES ($1, $2, 'repository', 'preview_ready'::job_state, 'repo', $3::jsonb)",
		jobID, bktID, previewJSON); err != nil {
		t.Fatalf("테스트 잡 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM ingest_job WHERE id = $1", jobID)
		_, _ = pool.Exec(context.Background(), "DELETE FROM review_item WHERE bucket_id = $1", bktID)
	})

	// 첫 커밋 — AMBIGUOUS 0.4로 들어간다.
	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("첫 커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 검수 승인 — 신뢰도 표기가 EXTRACTED·1.0으로 바뀐다.
	if err := mgr.Promote(context.Background(), bktID, gid, "EXTRACTED", 1.0); err != nil {
		t.Fatalf("Promote 실패: %v", err)
	}

	// 두 번째 커밋 — 같은 미리보기(AMBIGUOUS 0.4)를 다시 넣어도
	// 이미 있는 노드는 신뢰도 표기가 유지되어야 한다 (지시 43 D-35).
	jobID2 := "job-" + ulid.New()
	if _, err := pool.Exec(context.Background(),
		"INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, preview) "+
			"VALUES ($1, $2, 'repository', 'preview_ready'::job_state, 'repo', $3::jsonb)",
		jobID2, bktID, previewJSON); err != nil {
		t.Fatalf("두 번째 잡 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM ingest_job WHERE id = $1", jobID2)
	})

	rec = do(t, h, "POST", "/ingest/jobs/"+jobID2+"/commit", "jobId", jobID2, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("재커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 노드 조회 — 표기가 EXTRACTED·1.0 유지, 라벨은 갱신됨.
	// node_detail 뷰는 confidence까지 돌려준다 (tag_nodes는 confidence 미포함).
	nodes, err := mgr.Query(context.Background(), bktID, "node_detail", map[string]any{"gid": gid})
	if err != nil {
		t.Fatalf("node_detail 쿼리 실패: %v", err)
	}
	if len(nodes) != 1 {
		t.Fatalf("노드 수 = %d, 기대 1", len(nodes))
	}
	if nodes[0].ConfidenceTag != "EXTRACTED" {
		t.Errorf("재커밋 뒤 신뢰도 태그 = %s, 기대 EXTRACTED (승인 결과 유지)", nodes[0].ConfidenceTag)
	}
	if nodes[0].Confidence != 1.0 {
		t.Errorf("재커밋 뒤 신뢰도 = %v, 기대 1.0 (승인 결과 유지)", nodes[0].Confidence)
	}
}
