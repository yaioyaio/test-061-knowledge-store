// 지시 45(A) 재현 테스트 — 노드 적재 속성 결함 (D-38).
// 미리보기(유형·발췌 포함)를 커밋하면 그래프 노드에 유형·버킷·발췌가 채워져야 한다.
// 고치기 전: 커밋 계층은 Kind를 넘기지만 upsertNodeQuery가 n.type을 쓰지 않아
// 조회 시 빈 값이고, 미리보기의 발췌는 계층 어디에서도 전달되지 않는다.
// 수정 후: 아래 테스트가 모두 통과한다.

package ingesthandler

import (
	"context"
	"net/http"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/storesvc"
)

// TestCommitNodePropsThroughRealStore는 실제 커밋 경로를 통과한 결함 재현 테스트다.
// 미리보기 JSON(유형·발췌 포함) 잡을 CommitJob으로 커밋 → 실제 그래프 스토어에서
// node_detail로 읽으면 type·excerpt가 미리보기 값과 같아야 한다.
func TestCommitNodePropsThroughRealStore(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	// 실제 스토어 매니저 + storesvc 사용
	dir := t.TempDir()
	mgr := graphstore.NewStoreManager(dir, 10*1000000000) // 10초
	storeSvc := storesvc.New(pool, dir, "relate")

	// 실제 어댑터 체인: 커밋(미리보기 파싱) → 어댑터가 넘기는 속성 → 스토어 조회
	writer := &graphWriterAdapter{mgr: mgr}
	h.SetGraphWriter(writer)
	h.SetStoreLoader(NewStoreLoaderAdapter(storeSvc, dir, func(b string) string {
		return filepath.Join(dir, b+".rl")
	}))

	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{
			GID:           gidFor(t, bktID, 1),
			Label:         "테스트 개념",
			Type:          "Concept",
			ConfidenceTag: "EXTRACTED",
			Confidence:    0.9,
			Source:        "test.md",
			Excerpt:       "이것은 테스트 발췌입니다.",
		},
	})

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}

	ctx := context.Background()
	results, err := mgr.Query(ctx, bktID, "node_detail", map[string]any{"gid": gidFor(t, bktID, 1)})
	if err != nil {
		t.Fatalf("노드 조회 실패: %v", err)
	}
	if len(results) != 1 {
		t.Fatalf("조회 노드 수 = %d, 기대 1", len(results))
	}
	got := results[0]

	if got.Type != "Concept" {
		t.Errorf("커밋 후 노드 유형 = %q, 기대 'Concept'", got.Type)
	}
	if got.BucketID != bktID {
		t.Errorf("커밋 후 노드 버킷 = %q, 기대 %q", got.BucketID, bktID)
	}
	if got.Excerpt != "이것은 테스트 발췌입니다." {
		t.Errorf("커밋 후 노드 발췌 = %q, 기대 '이것은 테스트 발췌입니다.'", got.Excerpt)
	}
}

// TestCommitPassesExcerptToWriter는 커밋 계층이 발췌를 넘기는지 확인한다.
func TestCommitPassesExcerptToWriter(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{
			GID:           gidFor(t, bktID, 2),
			Label:         "발췌 노드",
			Type:          "Decision",
			ConfidenceTag: "EXTRACTED",
			Confidence:    0.8,
			Source:        "b.md",
			Excerpt:       "의사결정 발췌",
		},
	})

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}
	if len(writer.calls) != 1 || len(writer.calls[0].nodes) != 1 {
		t.Fatalf("UpsertNodes 호출 형태가 올바르지 않음")
	}
	n := writer.calls[0].nodes[0]
	if n.Kind != "Decision" {
		t.Errorf("커밋이 넘긴 유형 = %q, 기대 'Decision'", n.Kind)
	}
	if n.Excerpt != "의사결정 발췌" {
		t.Errorf("커밋이 넘긴 발췌 = %q, 기대 '의사결정 발췌'", n.Excerpt)
	}
}
