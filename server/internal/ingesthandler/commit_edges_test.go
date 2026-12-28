// 지시 42 (B) D-34 테스트 — 저장소 인제스트 ETL 서버 측.
// 시나리오: 유효 경로 저장소 연결 → 202 + 잡 1행 / 간선 포함 미리보기 커밋 시
// 그래프 간선 생김 / 제외한 노드에 닿는 간선 미적재 / 재구축 후 간선 유지(별도 파일) /
// 문서 잡 회귀(간선 없는 미리보기는 기존 동작 그대로).
// 실제 함수·핸들러를 부르고, 테스트 DB는 로컬 PG에 잔여물을 남기지 않는다.

package ingesthandler

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// 지시 42: 유효 경로 저장소 연결 → 202 + 잡 1행 + source_ref에 검증된 경로.
// 기존 TestConnectRepoOK가 상태/잡 수를 보므로, 여기서는 잡 행의 세부만 검증한다.
func TestConnectRepoJobRowDetails(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	tmpDir := t.TempDir()
	t.Setenv("REPO_ROOT", tmpDir)
	subDir := filepath.Join(tmpDir, "repos")
	if err := os.Mkdir(subDir, 0o755); err != nil {
		t.Fatalf("임시 디렉토리 생성 실패: %v", err)
	}

	body := `{"path":"` + subDir + `"}`
	rec := do(t, h, "POST", "/buckets/"+bktID+"/ingest/repos", "bucketId", bktID, body)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp struct {
		JobID string `json:"jobId"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}

	// 잡 1행 — kind='repository', state='queued', source_ref에 경로.
	var kind, state, sourceRef string
	err := pool.QueryRow(context.Background(),
		"SELECT kind, state, source_ref FROM ingest_job WHERE id = $1", resp.JobID).
		Scan(&kind, &state, &sourceRef)
	if err != nil {
		t.Fatalf("잡 행 조회 실패: %v", err)
	}
	if kind != "repository" {
		t.Errorf("kind = %s, 기대 repository", kind)
	}
	if state != "queued" {
		t.Errorf("state = %s, 기대 queued", state)
	}
	if sourceRef == "" {
		t.Error("source_ref 비어 있음 — 워커가 읽을 경로가 있어야 한다")
	}
	// 응답 본문에 절대 경로가 없어야 한다 (보안).
	if strings.Contains(rec.Body.String(), tmpDir) {
		t.Errorf("응답에 절대 경로 노출")
	}
}

// 지시 42: 간선 포함 미리보기 커밋 → 그래프 간선이 적재된다.
func TestCommitWithEdgesUpsertsGraphEdges(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	gidA := gidFor(t, bktID, 1)
	gidB := gidFor(t, bktID, 2)

	// 간선을 포함한 미리보기로 잡을 만든다.
	jobID := "job-" + ulid.New()
	preview := map[string]any{
		"nodes": []previewNode{
			{GID: gidA, Label: "개념A", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "repo/src/a.ts"},
			{GID: gidB, Label: "개념B", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "repo/src/b.ts"},
		},
		"edges": []previewEdge{
			{SrcGID: gidA, DstGID: gidB, EdgeType: "CALLS", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "repo/src/a.ts"},
		},
	}
	raw, err := json.Marshal(preview)
	if err != nil {
		t.Fatalf("미리보기 직렬화 실패: %v", err)
	}
	if _, err := pool.Exec(context.Background(),
		"INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, preview) "+
			"VALUES ($1, $2, 'repository', 'preview_ready'::job_state, 'repo', $3::jsonb)",
		jobID, bktID, string(raw)); err != nil {
		t.Fatalf("테스트 잡 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM ingest_job WHERE id = $1", jobID)
	})

	// 간선 쓰기 기록 스텁을 주입한다.
	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204 (본문: %s)", rec.Code, rec.Body.String())
	}

	// 노드는 2건 적재됐어야 한다.
	if len(writer.calls) != 1 || len(writer.calls[0].nodes) != 2 {
		t.Errorf("노드 적재 = %v, 기대 노드 2건 1회", writer.calls)
	}
	// 간선도 1건 적재됐어야 한다.
	if len(writer.edgeCall) != 1 {
		t.Fatalf("간선 적재 호출 수 = %d, 기대 1", len(writer.edgeCall))
	}
	edges := writer.edgeCall[0].edges
	if len(edges) != 1 {
		t.Fatalf("간선 수 = %d, 기대 1", len(edges))
	}
	if edges[0].SrcGID != gidA || edges[0].DstGID != gidB {
		t.Errorf("간선 양 끝 = %s→%s, 기대 %s→%s", edges[0].SrcGID, edges[0].DstGID, gidA, gidB)
	}
	if edges[0].EdgeType != "CALLS" {
		t.Errorf("간선 유형 = %s, 기대 CALLS", edges[0].EdgeType)
	}
}

// 지시 41+42: 제외한 노드에 닿는 간선은 커밋할 때 넣지 않는다.
func TestCommitExcludedNodeDropsTouchingEdges(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	gidA := gidFor(t, bktID, 1)
	gidB := gidFor(t, bktID, 2)

	jobID := "job-" + ulid.New()
	preview := map[string]any{
		"nodes": []previewNode{
			{GID: gidA, Label: "개념A", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "a.ts"},
			{GID: gidB, Label: "개념B", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "b.ts"},
		},
		"edges": []previewEdge{
			{SrcGID: gidA, DstGID: gidB, EdgeType: "CALLS", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "a.ts"},
		},
	}
	raw, err := json.Marshal(preview)
	if err != nil {
		t.Fatalf("미리보기 직렬화 실패: %v", err)
	}
	if _, err := pool.Exec(context.Background(),
		"INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, preview) "+
			"VALUES ($1, $2, 'repository', 'preview_ready'::job_state, 'repo', $3::jsonb)",
		jobID, bktID, string(raw)); err != nil {
		t.Fatalf("테스트 잡 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM ingest_job WHERE id = $1", jobID)
	})

	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	// 노드A를 제외한 커밋 — 간선도 빠진다.
	body := `{"excludedGids":["` + gidA + `"]}`
	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, body)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204 (본문: %s)", rec.Code, rec.Body.String())
	}

	// 노드는 1건만 (B).
	if len(writer.calls) != 1 || len(writer.calls[0].nodes) != 1 {
		t.Errorf("노드 적재 = %v, 기대 노드 1건", writer.calls)
	}
	// 간선은 0건 — 제외한 노드A에 닿는다.
	if len(writer.edgeCall) != 0 {
		t.Errorf("간선 적재 호출 = %v, 기대 없음 (제외 노드에 닿는 간선)", writer.edgeCall)
	}
}

// 지시 42: 문서 잡 회귀 — 간선 없는 미리보기는 기존 동작 그대로 (노드만 적재).
func TestCommitDocumentJobWithoutEdgesUnchanged(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	// 기존 헬퍼 그대로 — 간선 없는 문서 잡 미리보기.
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: gidFor(t, bktID, 1), Label: "문서A", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "doc.md"},
	})

	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204 (본문: %s)", rec.Code, rec.Body.String())
	}
	if len(writer.calls) != 1 || len(writer.calls[0].nodes) != 1 {
		t.Errorf("노드 적재 = %v, 기대 노드 1건 (문서 잡 회귀)", writer.calls)
	}
	// 간선 호출은 없어야 한다.
	if len(writer.edgeCall) != 0 {
		t.Errorf("간선 적재 호출 = %v, 기대 없음 (간선 없는 문서 잡)", writer.edgeCall)
	}
}
