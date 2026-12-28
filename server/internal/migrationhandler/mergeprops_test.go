// 지시 48 K1 보강 테스트 — 물리 병합 → 물리→논리 복원 뒤에도
// 소스 스토어 노드 속성(유형·발췌)이 그대로인지 확인한다.
// 진입점은 지시 32 실행기(TestRestoreOK와 동일한 방식).

package migrationhandler

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// TestMergeThenRestoreKeepsSourceNodeProps는 병합 후 논리 복원을 돌리고
// 소스 버킷의 노드 속성이 변하지 않았는지 확인한다 (지시 48 K1).
func TestMergeThenRestoreKeepsSourceNodeProps(t *testing.T) {
	h, pool := setup(t)
	buckets := seedBuckets(t, pool)
	a, b, target := buckets[0], buckets[1], buckets[2]

	graph := newFakeGraph()
	const srcExcerpt = "복원 뒤에도 남아야 하는 발췌"
	graph.nodes[a] = []GraphNodeInput{
		{
			GID: "ws1:" + a + ":n1", Label: "A1", Kind: "Concept",
			ConfidenceTag: "EXTRACTED", Confidence: 1.0,
			Source: "job-1/문서.md", Excerpt: srcExcerpt,
			CreatedAt: "2026-01-01T00:00:00Z",
		},
	}
	graph.nodes[b] = []GraphNodeInput{
		{GID: "ws1:" + b + ":n1", Label: "B1", Kind: "NOTE", ConfidenceTag: "INFERRED", Confidence: 0.5},
	}

	notifier := &fakeNotifier{}
	ex := newTestExecutor(t, pool, graph, notifier)
	h.SetExecutor(ex)
	t.Cleanup(ex.Shutdown)

	// 병합 — A·B → 대상.
	targetBktID := "bkt-" + strings.ToUpper(strings.ReplaceAll(ulid.New(), "-", ""))
	if _, err := pool.Exec(context.Background(),
		"UPDATE bucket SET id = $2 WHERE id = $1", target, targetBktID); err != nil {
		t.Fatalf("대상 버킷 ID 변경 실패: %v", err)
	}

	rec1 := do(t, h, "POST", "/migration/physical", "", "", physicalBody([]string{a, b}, targetBktID, ""))
	if rec1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422", rec1.Code)
	}
	tok := extractConfirmToken(t, rec1)
	rec2 := do(t, h, "POST", "/migration/physical", "", "", physicalBody([]string{a, b}, targetBktID, tok))
	if rec2.Code != http.StatusAccepted {
		t.Fatalf("2차 상태 = %d, 기대 202 (본문: %s)", rec2.Code, rec2.Body.String())
	}
	ex.Shutdown()

	// 병합 직후: 소스 노드 속성은 그대로, 대상에도 옮겨갔다.
	if len(graph.nodes[a]) != 1 || graph.nodes[a][0].Excerpt != srcExcerpt {
		t.Fatalf("병합 직후 소스 노드 속성이 बद났음: %+v", graph.nodes[a])
	}
	var copied bool
	for _, n := range graph.nodes[targetBktID] {
		if n.Excerpt == srcExcerpt && n.Kind == "Concept" {
			copied = true
		}
	}
	if !copied {
		t.Errorf("대상 노드에 소스의 유형·발췌가 없다: %+v", graph.nodes[targetBktID])
	}

	// 물리→논리 복원 — 스냅샷이 있어야 한다.
	snapshotID := seedSnapshot(t, pool)
	migID := seedMigration(t, pool, "physical_to_logical", []string{a, b}, targetBktID, snapshotID)
	_, _ = pool.Exec(context.Background(),
		"UPDATE migration SET state = 'completed', finished_at = now() WHERE id = $1", migID)
	_, _ = pool.Exec(context.Background(),
		"UPDATE bucket SET state = 'archived', archived_at = now() WHERE id = ANY($1)", []string{a, b})
	_, _ = pool.Exec(context.Background(),
		"UPDATE workspace SET integration_mode = 'physical'::integration_mode")
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			"UPDATE workspace SET integration_mode = 'logical'::integration_mode")
	})

	body1 := `{"migrationId":"` + migID + `"}`
	r1 := do(t, h, "POST", "/migration/restore-logical", "", "", body1)
	if r1.Code != http.StatusUnprocessableEntity {
		t.Fatalf("복원 1차 상태 = %d, 기대 422", r1.Code)
	}
	tok2 := extractConfirmToken(t, r1)
	body2 := `{"migrationId":"` + migID + `","confirmToken":"` + tok2 + `"}`
	r2 := do(t, h, "POST", "/migration/restore-logical", "", "", body2)
	if r2.Code != http.StatusAccepted {
		t.Fatalf("복원 2차 상태 = %d, 기대 202 (본문: %s)", r2.Code, r2.Body.String())
	}
	var resp struct {
		MigrationID string `json:"migrationId"`
	}
	_ = json.Unmarshal(r2.Body.Bytes(), &resp)

	ex.Shutdown()

	// 복원 뒤: 소스 스토어 노드의 속성(유형·발췌·출처·승인 표기)이 그대로다.
	if len(graph.nodes[a]) != 1 {
		t.Fatalf("복원 뒤 소스 노드 수 = %d, 기대 1", len(graph.nodes[a]))
	}
	n := graph.nodes[a][0]
	if n.Excerpt != srcExcerpt {
		t.Errorf("복원 뒤 소스 발췌 = %q, 기대 %q", n.Excerpt, srcExcerpt)
	}
	if n.Kind != "Concept" {
		t.Errorf("복원 뒤 소스 유형 = %q, 기대 'Concept'", n.Kind)
	}
	if n.Source != "job-1/문서.md" {
		t.Errorf("복원 뒤 소스 출처 = %q, 기대 소스 출처", n.Source)
	}
	if n.ConfidenceTag != "EXTRACTED" {
		t.Errorf("복원 뒤 소스 신뢰도 표기 = %q, 기대 'EXTRACTED'", n.ConfidenceTag)
	}
}
