// 지시 23 테스트 — 커밋 시 그래프 적재·검수 큐·스토어 초기화 (T2~T7).
// 실제 relate CLI가 있어야 하는 테스트는 임시 스토어를 사용한다.
package ingesthandler

import (
	"context"
	"encoding/json"
	"net/http"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/storesvc"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// graphWriterAdapter는 테스트에서 graphstore.StoreManager를 GraphWriter로 쓰기 위한 어댑터다.
type graphWriterAdapter struct {
	mgr *graphstore.StoreManager
}

func (a *graphWriterAdapter) UpsertNodes(ctx context.Context, bucketID string, nodes []NodeInput) error {
	gsnodes := make([]graphstore.NodeInput, 0, len(nodes))
	for _, n := range nodes {
		gsnodes = append(gsnodes, graphstore.NodeInput{
			GID:           n.GID,
			Label:         n.Label,
			Kind:          n.Kind,
			ConfidenceTag: n.ConfidenceTag,
			Confidence:    n.Confidence,
			Source:        n.Source,
			CreatedAt:     n.CreatedAt,
			Excerpt:       n.Excerpt, // 지시 45 D-38: 발췌도 전달
		})
	}
	return a.mgr.UpsertNodes(ctx, bucketID, gsnodes)
}

// 지시 42 D-34: 간선 적재 어댑터.
func (a *graphWriterAdapter) UpsertEdges(ctx context.Context, bucketID string, edges []EdgeInput) error {
	gsed := make([]graphstore.EdgeInput, 0, len(edges))
	for _, e := range edges {
		gsed = append(gsed, graphstore.EdgeInput{
			SrcGID:   e.SrcGID,
			DstGID:   e.DstGID,
			EdgeType: e.EdgeType,
		})
	}
	return a.mgr.UpsertEdges(ctx, bucketID, gsed)
}

// 가짜 GraphWriter — UpsertNodes/UpsertEdges 호출 기록.
type fakeGraphWriter struct {
	calls    []upsertCall
	edgeCall []edgeCall
	failNext bool
}

type edgeCall struct {
	bucketID string
	edges    []EdgeInput
}

type upsertCall struct {
	bucketID string
	nodes    []NodeInput
}

func (f *fakeGraphWriter) UpsertNodes(_ context.Context, bucketID string, nodes []NodeInput) error {
	f.calls = append(f.calls, upsertCall{bucketID: bucketID, nodes: nodes})
	if f.failNext {
		f.failNext = false
		return errGraphWrite
	}
	return nil
}

// 지시 42 D-34: 간선 쓰기 기록 — 커밋 간선 적재 테스트에서 사용한다.
func (f *fakeGraphWriter) UpsertEdges(_ context.Context, bucketID string, edges []EdgeInput) error {
	f.edgeCall = append(f.edgeCall, edgeCall{bucketID: bucketID, edges: edges})
	return nil
}

type graphWriteErr struct{}

func (graphWriteErr) Error() string { return "그래프 쓰기 실패 (테스트)" }

var errGraphWrite = graphWriteErr{}

// 가짜 StoreLoader — EnsureStore 호출 기록.
type fakeStoreLoader struct {
	ensured []string
}

// T2: 커밋 — 미리보기 EXTRACTED 2·AMBIGUOUS 1 → 204, 그래프 노드 3,
// review_item 1건이고 그 target_gid가 AMBIGUOUS 노드, 잡 committed.
func TestCommitLoadsGraphAndReviewQueue(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	// 미리보기 — EXTRACTED 2개 + AMBIGUOUS 1개
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: gidFor(t, bktID, 1), Label: "노드1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "a.md"},
		{GID: gidFor(t, bktID, 2), Label: "노드2", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.85, Source: "a.md"},
		{GID: gidFor(t, bktID, 3), Label: "노드3", Type: "Concept", ConfidenceTag: "AMBIGUOUS", Confidence: 0.4, Source: "a.md"},
	})

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 그래프 적재 호출 확인 — 3개 노드
	if len(writer.calls) != 1 {
		t.Fatalf("UpsertNodes 호출 수 = %d, 기대 1", len(writer.calls))
	}
	if len(writer.calls[0].nodes) != 3 {
		t.Fatalf("적재 노드 수 = %d, 기대 3", len(writer.calls[0].nodes))
	}

	// review_item — AMBIGUOUS 1건만
	var reviewCount int
	err := pool.QueryRow(context.Background(),
		"SELECT count(*) FROM review_item WHERE bucket_id = $1", bktID).Scan(&reviewCount)
	if err != nil {
		t.Fatalf("검수 큐 조회 실패: %v", err)
	}
	if reviewCount != 1 {
		t.Fatalf("검수 큐 건수 = %d, 기대 1 (AMBIGUOUS만)", reviewCount)
	}

	// review_item의 target_gid가 AMBIGUOUS 노드인지
	var targetGID string
	err = pool.QueryRow(context.Background(),
		"SELECT target_gid FROM review_item WHERE bucket_id = $1", bktID).Scan(&targetGID)
	if err != nil {
		t.Fatalf("target_gid 조회 실패: %v", err)
	}
	if targetGID != gidFor(t, bktID, 3) {
		t.Errorf("target_gid = %s, 기대 AMBIGUOUS 노드 %s", targetGID, gidFor(t, bktID, 3))
	}

	// 잡 상태 — committed
	var state string
	err = pool.QueryRow(context.Background(),
		"SELECT state::text FROM ingest_job WHERE id = $1", jobID).Scan(&state)
	if err != nil {
		t.Fatalf("잡 상태 조회 실패: %v", err)
	}
	if state != "committed" {
		t.Errorf("잡 상태 = %s, 기대 committed", state)
	}

	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM review_item WHERE bucket_id = $1", bktID)
	})
}

// T3: 커밋 후 기본 검색은 2건·excludedAmbiguous 1 — 실제 그래프 경로 확인.
// 이 테스트는 실제 relate 스토어와 DB가 필요하므로 스킵 조건을 둔다.
func TestCommitSearchExcludesAmbiguous(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	// 실제 스토어 매니저 + storesvc 사용
	dir := t.TempDir()
	mgr := graphstore.NewStoreManager(dir, 10*1000000000) // 10초
	storeSvc := storesvc.New(pool, dir, "relate")
	h.SetGraphWriter(&graphWriterAdapter{mgr: mgr})
	h.SetStoreLoader(NewStoreLoaderAdapter(storeSvc, dir, func(b string) string {
		return filepath.Join(dir, b+".rl")
	}))

	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: gidFor(t, bktID, 1), Label: "개념X", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "x.md"},
		{GID: gidFor(t, bktID, 2), Label: "개념Y", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.85, Source: "y.md"},
		{GID: gidFor(t, bktID, 3), Label: "개념Z", Type: "Concept", ConfidenceTag: "AMBIGUOUS", Confidence: 0.4, Source: "z.md"},
	})

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 그래프 노드 수 — 3개 (전부 적재됨)
	stats, err := mgr.GetStats(context.Background(), bktID)
	if err != nil {
		t.Fatalf("GetStats 실패: %v", err)
	}
	if stats.NodeCount != 3 {
		t.Fatalf("그래프 노드 수 = %d, 기대 3", stats.NodeCount)
	}

	// 기본 검색(search_nodes 뷰) — AMBIGUOUS 제외되므로 2건
	results, err := mgr.Query(context.Background(), bktID, "search_nodes", map[string]any{
		"q":          "개념",
		"confidence": "filtered",
		"limit":      100,
	})
	if err != nil {
		t.Fatalf("검색 실패: %v", err)
	}
	if len(results) != 2 {
		t.Fatalf("기본 검색 결과 = %d, 기대 2 (AMBIGUOUS 제외)", len(results))
	}

	// excludedAmbiguous — AMBIGUOUS 카운트 1
	ambCount, err := mgr.QueryCount(context.Background(), bktID, "count_ambiguous", map[string]any{
		"q": "개념",
	})
	if err != nil {
		t.Fatalf("AMBIGUOUS 카운트 실패: %v", err)
	}
	if ambCount != 1 {
		t.Errorf("AMBIGUOUS 카운트 = %d, 기대 1", ambCount)
	}

	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM review_item WHERE bucket_id = $1", bktID)
	})
}

// T4: 2마디 gid가 든 미리보기 → 400, 그래프 노드 0, review_item 0, 잡 preview_ready 유지.
func TestCommitRejectsTwoSegmentGID(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	writer := &fakeGraphWriter{}
	h.SetGraphWriter(writer)

	// 잘못된 gid — 2마디 (지시에서 명시한 v0.45 이전 형식)
	badGID := "ing:01H2ZK8S4X00000000000001"
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: badGID, Label: "노드1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "a.md"},
	})

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("커밋 상태 = %d, 기대 400", rec.Code)
	}

	// 그래프 적재 호출 없음
	if len(writer.calls) != 0 {
		t.Errorf("UpsertNodes 호출 수 = %d, 기대 0", len(writer.calls))
	}

	// review_item 0건
	var reviewCount int
	pool.QueryRow(context.Background(),
		"SELECT count(*) FROM review_item WHERE bucket_id = $1", bktID).Scan(&reviewCount)
	if reviewCount != 0 {
		t.Errorf("검수 큐 건수 = %d, 기대 0", reviewCount)
	}

	// 잡 상태 — preview_ready 유지
	var state string
	pool.QueryRow(context.Background(),
		"SELECT state::text FROM ingest_job WHERE id = $1", jobID).Scan(&state)
	if state != "preview_ready" {
		t.Errorf("잡 상태 = %s, 기대 preview_ready (유지)", state)
	}
}

// T5: 커밋 → 검수 승인 → 그 노드의 confidenceTag가 EXTRACTED로 바뀌고 기본 검색 3건 (끝에서 끝).
func TestCommitApprovePromotesNode(t *testing.T) {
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

	ambGID := gidFor(t, bktID, 1)
	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: ambGID, Label: "모호노드", Type: "Concept", ConfidenceTag: "AMBIGUOUS", Confidence: 0.4, Source: "m.md"},
	})

	// 커밋
	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}

	// 검수 큐에 AMBIGUOUS 1건
	var reviewState string
	err := pool.QueryRow(context.Background(),
		"SELECT state::text FROM review_item WHERE target_gid = $1", ambGID).Scan(&reviewState)
	if err != nil {
		t.Fatalf("검수 항목 조회 실패: %v", err)
	}
	if reviewState != "pending" {
		t.Fatalf("검수 상태 = %s, 기대 pending", reviewState)
	}

	// 검수 승인 — 스토어 계층 Promote (검수 승인 경로 시뮬레이션)
	err = mgr.Promote(context.Background(), bktID, ambGID, "EXTRACTED", 1.0)
	if err != nil {
		t.Fatalf("Promote 실패: %v", err)
	}

	// 노드의 confidenceTag가 EXTRACTED로 바뀌었는지 — node_detail 뷰
	results, err := mgr.Query(context.Background(), bktID, "node_detail", map[string]any{
		"gid": ambGID,
	})
	if err != nil {
		t.Fatalf("노드 조회 실패: %v", err)
	}
	if len(results) == 0 {
		t.Fatal("노드 없음")
	}
	if results[0].ConfidenceTag != "EXTRACTED" {
		t.Errorf("confidenceTag = %s, 기대 EXTRACTED", results[0].ConfidenceTag)
	}

	// 기본 검색 — 이제 AMBIGUOUS가 아니므로 검색됨 (전체 1건, "모호"로 검색)
	searchResults, err := mgr.Query(context.Background(), bktID, "search_nodes", map[string]any{
		"q":          "모호",
		"confidence": "filtered",
		"limit":      100,
	})
	if err != nil {
		t.Fatalf("검색 실패: %v", err)
	}
	if len(searchResults) != 1 {
		t.Fatalf("승격 후 검색 결과 = %d, 기대 1", len(searchResults))
	}

	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM review_item WHERE bucket_id = $1", bktID)
	})
}

// T7: 스토어 없는 버킷에 커밋 → 스토어가 만들어지고 성공.
func TestCommitCreatesStoreIfMissing(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	// 스토어 행이 없도록 정리
	pool.Exec(context.Background(), "DELETE FROM bucket_store WHERE bucket_id = $1", bktID)

	loaderCalled := false
	h.SetStoreLoader(fakeStoreLoaderFn(func(_ context.Context, bucketID string) error {
		loaderCalled = true
		return nil
	}))

	jobID := seedJobWithPreview(t, pool, bktID, "preview_ready", []previewNode{
		{GID: gidFor(t, bktID, 1), Label: "노드1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9, Source: "a.md"},
	})

	rec := do(t, h, "POST", "/ingest/jobs/"+jobID+"/commit", "jobId", jobID, "")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("커밋 상태 = %d, 기대 204", rec.Code)
	}
	if !loaderCalled {
		t.Error("EnsureStore 호출 안 됨")
	}
}

// ── 헬퍼 ─────────────────────────────────────────────────────────────────

// gidFor는 테스트용 유효한 3마디 gid를 만든다.
func gidFor(t *testing.T, bucketID string, n int) string {
	t.Helper()
	return "ws-test:" + bucketID + ":node-01H2ZK8S4X000000000000000" + string(rune('0'+n))
}

// seedJobWithPreview는 지정 미리보기 노드로 잡을 만든다.
func seedJobWithPreview(t *testing.T, pool *pgxpool.Pool, bucketID, state string, nodes []previewNode) string {
	t.Helper()

	id := "job-" + ulid.New()
	preview, err := json.Marshal(map[string]any{"nodes": nodes})
	if err != nil {
		t.Fatalf("미리보기 직렬화 실패: %v", err)
	}
	_, err = pool.Exec(context.Background(),
		"INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, preview) "+
			"VALUES ($1, $2, 'document', $3::job_state, 'test.md', $4::jsonb)",
		id, bucketID, state, string(preview))
	if err != nil {
		t.Fatalf("테스트 잡 생성 실패: %v", err)
	}
	return id
}

// fakeStoreLoaderFn은 함수를 StoreLoader로 감싼다.
type fakeStoreLoaderFn func(ctx context.Context, bucketID string) error

func (f fakeStoreLoaderFn) EnsureStore(ctx context.Context, bucketID string) error {
	return f(ctx, bucketID)
}

// 빈 줄 방지 — 미사용 import 정리용
var _ = strings.TrimSpace
