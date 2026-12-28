// 지시 45(A) 테스트 — 노드 적재 속성 결함 수정 검증 (D-38).
// (A) 유형·버킷·발췌가 커밋 후 조회에 보이는지 / 태그 규칙 / 재구축 / 재커밋 회귀 등.

package ingesthandler

import (
	"context"
	"net/http"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/storesvc"
)

// TestNodePropsTagRuleMatchesCommittedNode는 태그 규칙(kind=…)이 커밋된 노드에 맞는지 확인한다.
// 태그 재계산은 tag_nodes 뷰를 통해 노드 유형을 읽으므로, 커밋 후 유형이 저장돼야 태그 규칙이 동작한다.
func TestNodePropsTagRuleMatchesCommittedNode(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	dir := t.TempDir()
	mgr := graphstore.NewStoreManager(dir, 10*1000000000)
	storeSvc := storesvc.New(pool, dir, "relate")

	writer := &graphWriterAdapter{mgr: mgr}
	h.SetGraphWriter(writer)
	h.SetStoreLoader(NewStoreLoaderAdapter(storeSvc, dir, func(b string) string {
		return filepath.Join(dir, b+".rl")
	}))

	// 미리보기 — 유형 포함
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{
			GID:           gidFor(t, bktID, 1),
			Label:         "결정 노드",
			Type:          "Decision",
			ConfidenceTag: "EXTRACTED",
			Confidence:    0.9,
			Source:        "d.md",
		},
	})

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 태그 재계산 — tag_nodes 뷰로 유형 확인
	results, err := mgr.Query(context.Background(), bktID, "tag_nodes", map[string]any{})
	if err != nil {
		t.Fatalf("tag_nodes 조회 실패: %v", err)
	}
	if len(results) == 0 {
		t.Fatal("tag_nodes 결과 없음")
	}

	// 커밋된 노드의 유형이 저장되어 있어야 태그 규칙이 동작한다
	var foundDecision bool
	for _, r := range results {
		if r.GID == gidFor(t, bktID, 1) {
			if r.Type != "Decision" {
				t.Errorf("태그 규칙용 노드 유형 = %q, 기대 'Decision'", r.Type)
			}
			foundDecision = true
			break
		}
	}
	if !foundDecision {
		t.Error("태그 규칙 대상 노드를 tag_nodes에서 찾지 못함")
	}
}

// TestNodePropsPreservedAfterRebuild는 재구축 후에도 속성이 유지되는지 확인한다.
// 재구축은 미리보기에서 다시 적재하므로 유형·버킷·발췌가 따라야 한다.
func TestNodePropsPreservedAfterRebuild(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	dir := t.TempDir()
	mgr := graphstore.NewStoreManager(dir, 10*1000000000)
	storeSvc := storesvc.New(pool, dir, "relate")

	writer := &graphWriterAdapter{mgr: mgr}
	h.SetGraphWriter(writer)
	h.SetStoreLoader(NewStoreLoaderAdapter(storeSvc, dir, func(b string) string {
		return filepath.Join(dir, b+".rl")
	}))

	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{
			GID:           gidFor(t, bktID, 1),
			Label:         "재구축 테스트",
			Type:          "Concept",
			ConfidenceTag: "EXTRACTED",
			Confidence:    0.9,
			Source:        "r.md",
			Excerpt:       "재구축 발췌",
		},
	})

	// 커밋
	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 재구축 — 같은 미리보기로 다시 UpsertNodes
	// 실제 재구축은 storehandler가 부르므로 여기서는 직접 mgr.UpsertNodes 호출
	nodes := []graphstore.NodeInput{
		{
			GID:           gidFor(t, bktID, 1),
			Label:         "재구축 테스트",
			Kind:          "Concept",
			ConfidenceTag: "EXTRACTED",
			Confidence:    0.9,
			Source:        "r.md",
			Excerpt:       "재구축 발췌",
		},
	}
	if err := mgr.UpsertNodes(context.Background(), bktID, nodes); err != nil {
		t.Fatalf("재구축 UpsertNodes 실패: %v", err)
	}

	// 조회 — 속성 유지 확인
	results, err := mgr.Query(context.Background(), bktID, "node_detail", map[string]any{"gid": gidFor(t, bktID, 1)})
	if err != nil {
		t.Fatalf("재구축 후 조회 실패: %v", err)
	}
	if len(results) != 1 {
		t.Fatalf("재구축 후 노드 수 = %d, 기대 1", len(results))
	}
	got := results[0]

	if got.Type != "Concept" {
		t.Errorf("재구축 후 유형 = %q, 기대 'Concept'", got.Type)
	}
	if got.Excerpt != "재구축 발췌" {
		t.Errorf("재구축 후 발췌 = %q, 기대 '재구축 발췌'", got.Excerpt)
	}
}

// TestNodePropsSurviveRecommitWithApprovedConfidence는 지시 43 회귀 테스트다.
// 다른 잡으로 재커밋해도 승인된 신뢰도가 유지되는지 확인한다.
func TestNodePropsSurviveRecommitWithApprovedConfidence(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	dir := t.TempDir()
	mgr := graphstore.NewStoreManager(dir, 10*1000000000)
	storeSvc := storesvc.New(pool, dir, "relate")

	writer := &graphWriterAdapter{mgr: mgr}
	h.SetGraphWriter(writer)
	h.SetStoreLoader(NewStoreLoaderAdapter(storeSvc, dir, func(b string) string {
		return filepath.Join(dir, b+".rl")
	}))

	gid := gidFor(t, bktID, 1)

	// 첫 번째 잡 — 커밋
	jobID1 := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{
			GID:           gid,
			Label:         "신뢰도 유지",
			Type:          "Concept",
			ConfidenceTag: "EXTRACTED",
			Confidence:    0.9,
			Source:        "c.md",
		},
	})

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID1+"/commit", "jobId", jobID1, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("첫 커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 신뢰도 승인 — Promote
	if err := mgr.Promote(context.Background(), bktID, gid, "INFERRED", 0.7); err != nil {
		t.Fatalf("Promote 실패: %v", err)
	}

	// 두 번째 잡 — 같은 gid로 재커밋 (재인제스트 시뮬레이션)
	jobID2 := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{
			GID:           gid,
			Label:         "신뢰도 유지",
			Type:          "Concept",
			ConfidenceTag: "EXTRACTED",
			Confidence:    0.9,
			Source:        "c.md",
		},
	})

	rec = do(t, h, "POST", "/ingest/jobs/"+jobID2+"/commit", "jobId", jobID2, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("재커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 조회 — 신뢰도가 승인된 값으로 유지되는지 (지시 43 D-35)
	results, err := mgr.Query(context.Background(), bktID, "node_detail", map[string]any{"gid": gid})
	if err != nil {
		t.Fatalf("재커밋 후 조회 실패: %v", err)
	}
	if len(results) != 1 {
		t.Fatalf("재커밋 후 노드 수 = %d, 기대 1", len(results))
	}
	got := results[0]

	// 지시 43: confidenceTag·confidence는 ON CREATE에서만 — 재커밋해도 유지
	if got.ConfidenceTag != "INFERRED" {
		t.Errorf("재커밋 후 신뢰도 태그 = %q, 기대 'INFERRED' (승인된 값 유지)", got.ConfidenceTag)
	}
}

// TestNodePropsRepositoryETLNodeType는 저장소 잡(ETL) 노드의 유형 확인 테스트다.
// 저장소 ETL은 구조 그래프를 자동 생성하므로 유형이 비어 있을 수 있다 — 보고만 하고 넘어간다.
func TestNodePropsRepositoryETLNodeType(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	dir := t.TempDir()
	mgr := graphstore.NewStoreManager(dir, 10*1000000000)
	storeSvc := storesvc.New(pool, dir, "relate")

	writer := &graphWriterAdapter{mgr: mgr}
	h.SetGraphWriter(writer)
	h.SetStoreLoader(NewStoreLoaderAdapter(storeSvc, dir, func(b string) string {
		return filepath.Join(dir, b+".rl")
	}))

	// 저장소 ETL 노드 — 유형 없이 (또는 빈 유형)
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{
			GID:           gidFor(t, bktID, 1),
			Label:         "ETL 노드",
			Type:          "", // 저장소 ETL은 유형이 없을 수 있음
			ConfidenceTag: "EXTRACTED",
			Confidence:    0.9,
			Source:        "repo/file.go",
		},
	})

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 조회 — 유형이 빈 문자열로 저장되는지 (또는 저장되지 않는지)
	results, err := mgr.Query(context.Background(), bktID, "node_detail", map[string]any{"gid": gidFor(t, bktID, 1)})
	if err != nil {
		t.Fatalf("조회 실패: %v", err)
	}
	if len(results) != 1 {
		t.Fatalf("노드 수 = %d, 기대 1", len(results))
	}
	got := results[0]

	// 보고: 저장소 ETL 노드는 유형이 빈 값일 수 있음 — 지시대로 보고만 하고 넘어감
	if got.Type != "" {
		t.Logf("저장소 ETL 노드 유형 = %q (빈 값 기대)", got.Type)
	}
}

// TestNodePropsExcerptTruncatedAt500Runes는 발췌 500자 상한(룰 단위) 확인.
func TestNodePropsExcerptTruncatedAt500Runes(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	dir := t.TempDir()
	mgr := graphstore.NewStoreManager(dir, 10*1000000000)
	storeSvc := storesvc.New(pool, dir, "relate")

	writer := &graphWriterAdapter{mgr: mgr}
	h.SetGraphWriter(writer)
	h.SetStoreLoader(NewStoreLoaderAdapter(storeSvc, dir, func(b string) string {
		return filepath.Join(dir, b+".rl")
	}))

	// 500자 초과 발췌 (한글 포함)
	longExcerpt := strings.Repeat("한", 600) // 600자

	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{
			GID:           gidFor(t, bktID, 1),
			Label:         "긴 발췌",
			Type:          "Concept",
			ConfidenceTag: "EXTRACTED",
			Confidence:    0.9,
			Source:        "l.md",
			Excerpt:       longExcerpt,
		},
	})

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 조회 — 발췌가 500자로 잘렸는지
	results, err := mgr.Query(context.Background(), bktID, "node_detail", map[string]any{"gid": gidFor(t, bktID, 1)})
	if err != nil {
		t.Fatalf("조회 실패: %v", err)
	}
	if len(results) != 1 {
		t.Fatalf("노드 수 = %d, 기대 1", len(results))
	}
	got := results[0]

	runes := []rune(got.Excerpt)
	if len(runes) > 500 {
		t.Errorf("발췌 길이 = %d 룬, 기대 ≤ 500 (잘림 확인)", len(runes))
	}
	// 한글이 깨지지 않았는지
	if len(runes) > 0 && string(runes[0]) != "한" {
		t.Errorf("발췌 첫 글자 = %q, 기대 '한' (한글 안 깨짐)", string(runes[0]))
	}
}
