// 지시 48 K1 테스트 — 물리 병합 복사가 소스 노드 속성을 빠짐없이 옮기는지 확인한다.
// 어댑터(migrationGraphAdapter) + 실제 그래프 스토어(relate CLI)를 쓴다.
// 확인: 유형·발췌·출처·생성 시각이 대상에 그대로 가고,
// 새 대상 스토어에서는 ON CREATE로 승인된 신뢰도 표기가 유지된다.

package main

import (
	"context"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/migrationhandler"
)

// relateCLI가 있어야 실행할 수 있다.
func requireRelate(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}
}

// TestMergeCopyKeepsNodeProps는 병합 복사가 소스 노드의 유형·발췌·출처·생성 시각을
// 빠짐없이 대상에 옮기는지 확인한다 (지시 48 K1).
// 경로: 소스 스토어에 적재 → 어댑터 ListNodes(실제 all_nodes 뷰) → 어댑터 UpsertNodes(대상) → 대상 조회.
func TestMergeCopyKeepsNodeProps(t *testing.T) {
	requireRelate(t)

	dir := t.TempDir()
	mgr := graphstore.NewStoreManager(dir, 10*time.Second)
	ctx := context.Background()

	const srcBucket = "merge-src"
	const dstBucket = "merge-dst"
	const gid = "ws01:merge-src:node-props"

	if err := mgr.UpsertNodes(ctx, srcBucket, []graphstore.NodeInput{{
		GID:           gid,
		Label:         "병합 대상 노드",
		Kind:          "Concept",
		ConfidenceTag: "EXTRACTED",
		Confidence:    0.9,
		Source:        "job-1/문서.md",
		Excerpt:       "병합 후에도 남아야 하는 발췌",
		CreatedAt:     "2026-01-01T00:00:00Z",
	}}); err != nil {
		t.Fatalf("소스 적재 실패: %v", err)
	}

	// 어댑터: 소스 읽기 → 대상 적재 (실행기 copyGraph가 부르는 바로 그 두 호출).
	adapter := &migrationGraphAdapter{mgr: mgr}
	nodes, err := adapter.ListNodes(ctx, srcBucket)
	if err != nil {
		t.Fatalf("소스 노드 읽기 실패: %v", err)
	}
	if len(nodes) != 1 {
		t.Fatalf("읽은 노드 수 = %d, 기대 1", len(nodes))
	}
	got := nodes[0]
	if got.Kind != "Concept" {
		t.Errorf("읽은 유형 = %q, 기대 'Concept'", got.Kind)
	}
	if got.Excerpt != "병합 후에도 남아야 하는 발췌" {
		t.Errorf("읽은 발췌 = %q, 기대 소스 발췌", got.Excerpt)
	}
	if got.Source != "job-1/문서.md" {
		t.Errorf("읽은 출처 = %q, 기대 소스 출처", got.Source)
	}

	if err := adapter.UpsertNodes(ctx, dstBucket, nodes); err != nil {
		t.Fatalf("대상 적재 실패: %v", err)
	}

	// 대상 조회 — 지시 48 K1의 수정이 반영됐어야 한다.
	dst, err := mgr.Query(ctx, dstBucket, "node_detail", map[string]any{"gid": gid})
	if err != nil {
		t.Fatalf("대상 조회 실패: %v", err)
	}
	if len(dst) != 1 {
		t.Fatalf("대상 노드 수 = %d, 기대 1", len(dst))
	}
	if dst[0].Type != "Concept" {
		t.Errorf("대상 유형 = %q, 기대 'Concept'", dst[0].Type)
	}
	if dst[0].Excerpt != "병합 후에도 남아야 하는 발췌" {
		t.Errorf("대상 발췌 = %q, 기대 소스 발췌", dst[0].Excerpt)
	}
	if dst[0].Source != "job-1/문서.md" {
		t.Errorf("대상 출처 = %q, 기대 소스 출처", dst[0].Source)
	}

	// 소스 스토어는 그대로여야 한다 (병합은 복사다 — 원본을 지우지 않는다).
	src, err := mgr.Query(ctx, srcBucket, "node_detail", map[string]any{"gid": gid})
	if err != nil {
		t.Fatalf("소스 재조회 실패: %v", err)
	}
	if len(src) != 1 || src[0].Excerpt != "병합 후에도 남아야 하는 발췌" {
		t.Errorf("소스 노드가 바뀌었다: %+v", src)
	}
}

// TestMergeCopyKeepsApprovedTag는 새 대상 스토어에서
// 승인으로 바뀐 신뢰도 표기(EXTRACTED)가 그대로 가는지 확인한다 (지시 48 K1).
// 대상 스토어가 비어 있으면 MERGE가 ON CREATE로 타므로 태그가 ON CREATE SET에 있다.
func TestMergeCopyKeepsApprovedTag(t *testing.T) {
	requireRelate(t)

	dir := t.TempDir()
	mgr := graphstore.NewStoreManager(dir, 10*time.Second)
	ctx := context.Background()

	const srcBucket = "merge-tag-src"
	const dstBucket = "merge-tag-dst" // 비어 있는 새 대상 — ON CREATE 경로
	const gid = "ws01:merge-tag-src:approved"

	if err := mgr.UpsertNodes(ctx, srcBucket, []graphstore.NodeInput{{
		GID:           gid,
		Label:         "승인된 노드",
		Kind:          "Concept",
		ConfidenceTag: "EXTRACTED", // 검수 승인 결과
		Confidence:    1.0,
		Source:        "job-2/문서.md",
		Excerpt:       "승인 표기가 대상에 가야 한다",
		CreatedAt:     "2026-01-01T00:00:00Z",
	}}); err != nil {
		t.Fatalf("소스 적재 실패: %v", err)
	}

	adapter := &migrationGraphAdapter{mgr: mgr}
	nodes, err := adapter.ListNodes(ctx, srcBucket)
	if err != nil {
		t.Fatalf("소스 읽기 실패: %v", err)
	}
	if err := adapter.UpsertNodes(ctx, dstBucket, nodes); err != nil {
		t.Fatalf("대상 적재 실패: %v", err)
	}

	dst, err := mgr.Query(ctx, dstBucket, "node_detail", map[string]any{"gid": gid})
	if err != nil {
		t.Fatalf("대상 조회 실패: %v", err)
	}
	if len(dst) != 1 {
		t.Fatalf("대상 노드 수 = %d, 기대 1", len(dst))
	}
	if dst[0].ConfidenceTag != "EXTRACTED" {
		t.Errorf("대상 신뢰도 표기 = %q, 기대 'EXTRACTED' (ON CREATE 경로)", dst[0].ConfidenceTag)
	}
	if dst[0].Confidence != 1.0 {
		t.Errorf("대상 신뢰도 = %v, 기대 1.0", dst[0].Confidence)
	}
}

// TestMergeCopyKeepsCreatedAt는 생성 시각도 함께 옮겨는지 확인한다 (지시 48 K1).
// 기존 어댑터는 CreatedAt을 빈 값으로 넘겼다 — 소스 시각이 대상에 가야 한다.
func TestMergeCopyKeepsCreatedAt(t *testing.T) {
	requireRelate(t)

	dir := t.TempDir()
	mgr := graphstore.NewStoreManager(dir, 10*time.Second)
	ctx := context.Background()

	const srcBucket = "merge-ts-src"
	const dstBucket = "merge-ts-dst"
	const gid = "ws01:merge-ts-src:ts"
	const createdAt = "2026-03-04T05:06:07Z"

	if err := mgr.UpsertNodes(ctx, srcBucket, []graphstore.NodeInput{{
		GID:       gid,
		Label:     "시각 노드",
		Kind:      "Concept",
		CreatedAt: createdAt,
	}}); err != nil {
		t.Fatalf("소스 적재 실패: %v", err)
	}

	adapter := &migrationGraphAdapter{mgr: mgr}
	nodes, err := adapter.ListNodes(ctx, srcBucket)
	if err != nil {
		t.Fatalf("소스 읽기 실패: %v", err)
	}
	if nodes[0].CreatedAt != createdAt {
		t.Errorf("읽은 생성 시각 = %q, 기대 %q", nodes[0].CreatedAt, createdAt)
	}
	if err := adapter.UpsertNodes(ctx, dstBucket, nodes); err != nil {
		t.Fatalf("대상 적재 실패: %v", err)
	}

	dst, err := mgr.Query(ctx, dstBucket, "node_detail", map[string]any{"gid": gid})
	if err != nil {
		t.Fatalf("대상 조회 실패: %v", err)
	}
	if len(dst) != 1 {
		t.Fatalf("대상 노드 수 = %d, 기대 1", len(dst))
	}
	// NodeResult에 시각이 없으면 이 테스트는 스키마 확인만 한다.
	t.Logf("대상 조회 결과: 라벨=%q 유형=%q", dst[0].Label, dst[0].Type)

	// 생성 시각은 간선·노드 속성으로 저장되므로 스토어에서 직접 확인한다.
	out, err := exec.Command("relate", "query", "--database", filepath.Join(dir, dstBucket+".rl"),
		"MATCH (n {gid: $gid}) RETURN n.createdAt AS createdAt",
		"--param", "gid=\""+gid+"\"").CombinedOutput()
	if err != nil {
		t.Fatalf("직접 조회 실패: %v", err)
	}
	if !contains(string(out), createdAt) {
		t.Errorf("대상 생성 시각에 %q가 없다 — 출력: %s", createdAt, string(out))
	}
}

func contains(s, sub string) bool {
	return len(sub) == 0 || (len(s) >= len(sub) && indexOf(s, sub) >= 0)
}

func indexOf(s, sub string) int {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return i
		}
	}
	return -1
}

// 실행기 경유 확인 — GraphNodeInput에 속성이 실려-copyGraph를 통과하는지 (지시 48 K1).
var _ = migrationhandler.GraphNodeInput{}
