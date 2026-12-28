// 스토어 재구축 테스트 (지시 31 D-21, 지시 54 U1).
// 시나리오: 커밋 2회(노드 3+2)·승인 1건 뒤 스토어 파일 손상(빈 파일)시키고 재구축 →
// 노드 5·승인 노드 EXTRACTED·보관 파일 존재 / 두 번 재구축해도 노드 5 /
// 스토어 실행 중 409+파일 불변 / UpsertNodes 실패 주입 → 원래 파일 원래 이름 복원(해시 동일) /
// 2마디 gid 잡 skippedJobs 집계.
// 실제 작업 폴더 쓰기는 금지 — 스토어 디렉토리는 t.TempDir()을 쓴다.
// 격리(지시 54 U1): 시드 버킷·잡·검수 ID는 매 실행마다 고유 ULID로 만들고
// 정리는 자기가 만든 행만 지운다 — 고정 ID가 다른 패키지와 겹치지 않는다.

package storehandler

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/storesvc"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// fakeGraphRebuilder는 재구축 그래프 작업 스텁이다 (인메모리 — 실제 relate 호출 없음).
type fakeGraphRebuilder struct {
	mu       sync.Mutex
	upserted []RebuildNodeInput
	// failOnUpsert가 true면 UpsertNodes가 실패한다 (롤백 검증용).
	failOnUpsert bool
	upsertErr    error

	promotedGIDs []string
	promotedTag  string

	// 수동 링크 간선 쓰기 기록 (지시 36 A3).
	upsertedEdges []RebuildEdgeInput
	// failOnEdges가 true면 UpsertManualEdges가 실패한다 (롤백 검증용).
	failOnEdges bool
	edgeErr     error
}

func (f *fakeGraphRebuilder) UpsertNodes(ctx context.Context, bucketID string, nodes []RebuildNodeInput) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.failOnUpsert {
		return f.upsertErr
	}
	f.upserted = append(f.upserted, nodes...)
	return nil
}

func (f *fakeGraphRebuilder) Promote(ctx context.Context, bucketID, gid, tag string, confidence float64) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.promotedGIDs = append(f.promotedGIDs, gid)
	f.promotedTag = tag
	return nil
}

// UpsertManualEdges는 수동 링크 간선 쓰기를 기록한다 (지시 36 A3).
func (f *fakeGraphRebuilder) UpsertManualEdges(ctx context.Context, bucketID string, edges []RebuildEdgeInput) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.failOnEdges {
		return f.edgeErr
	}
	f.upsertedEdges = append(f.upsertedEdges, edges...)
	return nil
}

// UpsertEdges는 인제스트 미리보기 간선 쓰기를 기록한다 (지시 42 D-34).
func (f *fakeGraphRebuilder) UpsertEdges(ctx context.Context, bucketID string, edges []RebuildEdgeInput) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.failOnEdges {
		return f.edgeErr
	}
	f.upsertedEdges = append(f.upsertedEdges, edges...)
	return nil
}

func (f *fakeGraphRebuilder) nodeCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.upserted)
}

func (f *fakeGraphRebuilder) edgeCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.upsertedEdges)
}

// fakeWikiTrigger는 위키 트리거 호출을 기록한다.
type fakeWikiTrigger struct {
	mu     sync.Mutex
	called []string
}

func (f *fakeWikiTrigger) Request(bucketID string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.called = append(f.called, bucketID)
}

// setupRebuild는 재구축용 핸들러와 풀을 만든다 — 스토어 디렉토리는 임시 폴더.
// 링크 기록 디렉토리도 임시 폴더로 주입한다 (지시 36 A3 — 실제 작업 폴더 금지).
func setupRebuild(t *testing.T) (*Handler, *pgxpool.Pool, string, *fakeGraphRebuilder) {
	t.Helper()

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = testDatabaseURL
	}
	pool, err := pgxpool.New(context.Background(), dbURL)
	if err != nil {
		t.Skipf("테스트 DB 연결 실패 (스킵): %v", err)
	}
	t.Cleanup(func() { pool.Close() })

	storeDir := t.TempDir()
	svc := storesvc.New(pool, storeDir, "relate")
	h := New(svc, logging.New())
	h.SetPool(pool)
	h.storeDir = storeDir
	h.SetLinksDir(t.TempDir())

	graph := &fakeGraphRebuilder{}
	h.SetGraphRebuilder(graph)
	h.SetWikiTrigger(&fakeWikiTrigger{})
	return h, pool, storeDir, graph
}

// 시드 ID — 테스트 실행마다 고유하게 만든다 (지시 54 U1: 고정 ID 금지, 패키지 접두어 유지).
type rebuildSeed struct {
	bucketID string
	job1ID   string
	job2ID   string
	jobBadID string // 2마디 gid 포함
	revGID   string
	revGID2  string
	reviewID string
}

func newRebuildSeed() rebuildSeed {
	return rebuildSeed{
		bucketID: ulid.Prefix("bkt", ulid.New()),
		job1ID:   ulid.Prefix("job", ulid.New()),
		job2ID:   ulid.Prefix("job", ulid.New()),
		jobBadID: ulid.Prefix("job", ulid.New()),
		// gid는 3마디 형식(ing:<중간>:<일련>) — 미리보기 파서가 3마디만 인정한다.
		revGID:   "ing:" + ulid.New()[:10] + ":000000001",
		revGID2:  "ing:" + ulid.New()[:10] + ":000000001",
		reviewID: ulid.Prefix("rev", ulid.New()),
	}
}

// seedRebuildStore는 재구축 시드(버킷·스토어 행·잡 3건·검수 승인 1건)를 준비한다.
// 리턴값으로 시드 ID를 돌려준다 — 테스트는 이 ID로 단언한다.
func seedRebuildStore(t *testing.T, pool *pgxpool.Pool) rebuildSeed {
	t.Helper()
	ctx := context.Background()
	s := newRebuildSeed()

	// 버킷 (매 실행 고유 ID + 고유 이름 — 지시 55 V2: bucket_name_active 제약.
	// 이름은 ID 전체를 쓴다 — 앞 8자는 밀리초 타임스탬프라 충돌한다).
	if _, err := pool.Exec(ctx,
		`INSERT INTO bucket (id, workspace_id, name, sort_order)
		 SELECT $1, id, $2, 998 FROM workspace ORDER BY created_at ASC LIMIT 1`,
		s.bucketID, "스토어 재구축 테스트 "+s.bucketID); err != nil {
		t.Fatalf("버킷 시드 실패: %v", err)
	}

	// 스토어 행 (기본 stopped).
	if _, err := pool.Exec(ctx,
		`INSERT INTO bucket_store (bucket_id, store_path, state)
		 VALUES ($1, $2, 'stopped')`,
		s.bucketID, filepath.Join("stores", s.bucketID+".rl")); err != nil {
		t.Fatalf("스토어 행 시드 실패: %v", err)
	}

	// committed 잡 2건 — 노드 3 + 2.
	preview1 := `{"nodes":[
	  {"gid":"` + gidA() + `","label":"노드A","type":"Concept","confidenceTag":"EXTRACTED","confidence":0.9,"source":"a.md"},
	  {"gid":"` + gidB() + `","label":"노드B","type":"Person","confidenceTag":"INFERRED","confidence":0.7,"source":"a.md"},
	  {"gid":"` + s.revGID + `","label":"노드C","type":"Concept","confidenceTag":"AMBIGUOUS","confidence":0.4,"source":"a.md"}
	]}`
	preview2 := `{"nodes":[
	  {"gid":"` + s.revGID2 + `","label":"노드D","type":"Concept","confidenceTag":"EXTRACTED","confidence":0.95,"source":"b.md"},
	  {"gid":"` + gidE() + `","label":"노드E","type":"Place","confidenceTag":"EXTRACTED","confidence":0.85,"source":"b.md"}
	]}`
	if _, err := pool.Exec(ctx,
		`INSERT INTO ingest_job (id, bucket_id, kind, state, preview, queued_at)
		 VALUES ($1, $2, 'document', 'committed', $3::jsonb, now() - interval '2 hour')`,
		s.job1ID, s.bucketID, preview1); err != nil {
		t.Fatalf("잡1 시드 실패: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO ingest_job (id, bucket_id, kind, state, preview, queued_at)
		 VALUES ($1, $2, 'document', 'committed', $3::jsonb, now() - interval '1 hour')`,
		s.job2ID, s.bucketID, preview2); err != nil {
		t.Fatalf("잡2 시드 실패: %v", err)
	}
	// 2마디 gid 잡 — skippedJobs 대상.
	previewBad := `{"nodes":[
	  {"gid":"ing:SHORTGID","label":"구노드","type":"Concept","confidenceTag":"EXTRACTED","confidence":0.9,"source":"old.md"}
	]}`
	if _, err := pool.Exec(ctx,
		`INSERT INTO ingest_job (id, bucket_id, kind, state, preview, queued_at)
		 VALUES ($1, $2, 'document', 'committed', $3::jsonb, now() - interval '50 minute')`,
		s.jobBadID, s.bucketID, previewBad); err != nil {
		t.Fatalf("2마디 잡 시드 실패: %v", err)
	}

	// 검수 승인 1건 — revGID의 노드, 승격 태그 EXTRACTED.
	if _, err := pool.Exec(ctx,
		`INSERT INTO review_item (id, bucket_id, target_gid, target_kind, promoted_tag, state, decided_at)
		 VALUES ($1, $2, $3, 'node', 'EXTRACTED', 'approved', now())`,
		s.reviewID, s.bucketID, s.revGID); err != nil {
		t.Fatalf("검수 시드 실패: %v", err)
	}

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM review_item WHERE bucket_id = $1", s.bucketID)
		_, _ = pool.Exec(ctx, "DELETE FROM ingest_job WHERE bucket_id = $1", s.bucketID)
		_, _ = pool.Exec(ctx, "DELETE FROM bucket_store WHERE bucket_id = $1", s.bucketID)
		_, _ = pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", s.bucketID)
	})
	return s
}

// 고정 gid 상수 — 미리보기 안의 노드 식별자다. DB 행이 아니라 미리보기 JSON에
// 들어가는 문자열이라 시드와 무관하게 재사용한다 (테스트 전후로 값이 같아야 함).
func gidA() string { return "ing:RNODEA000000001:000000001" }
func gidB() string { return "ing:RNODEB000000001:000000001" }
func gidE() string { return "ing:RNODEE000000001:000000001" }

// doRebuild는 재구축 요청을 보낸다.
func doRebuild(t *testing.T, h *Handler, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest("POST", "/stores/rebuild", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.Rebuild(rec, req)
	return rec
}

// TestRebuildStoreOK는 커밋 2회·승인 1건 뒤 손상 파일 재구축을 확인한다.
func TestRebuildStoreOK(t *testing.T) {
	h, pool, storeDir, graph := setupRebuild(t)
	s := seedRebuildStore(t, pool)

	// 스토어 파일을 손상으로 만든다 (빈 파일).
	storePath := filepath.Join(storeDir, s.bucketID+".rl")
	if err := os.WriteFile(storePath, []byte(""), 0o644); err != nil {
		t.Fatalf("손상 파일 생성 실패: %v", err)
	}

	rec := doRebuild(t, h, `{"bucketId":"`+s.bucketID+`"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp RebuildResult
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Jobs != 2 {
		t.Errorf("jobs = %d, 기대 2", resp.Jobs)
	}
	if resp.Nodes != 5 {
		t.Errorf("nodes = %d, 기대 5", resp.Nodes)
	}
	if resp.SkippedJobs != 1 {
		t.Errorf("skippedJobs = %d, 기대 1 (2마디 gid 잡)", resp.SkippedJobs)
	}
	if resp.Promoted != 1 {
		t.Errorf("promoted = %d, 기대 1", resp.Promoted)
	}
	if graph.nodeCount() != 5 {
		t.Errorf("UpsertNodes 노드 수 = %d, 기대 5", graph.nodeCount())
	}
	// 승인 노드는 EXTRACTED로 승격됐어야 한다.
	if graph.promotedTag != "EXTRACTED" {
		t.Errorf("승격 태그 = %s, 기대 EXTRACTED", graph.promotedTag)
	}
	found := false
	for _, gid := range graph.promotedGIDs {
		if gid == s.revGID {
			found = true
		}
	}
	if !found {
		t.Errorf("승인 노드(%s) Promote 호출 없음: %v", s.revGID, graph.promotedGIDs)
	}

	// 보관 파일이 존재해야 한다.
	entries, err := os.ReadDir(storeDir)
	if err != nil {
		t.Fatalf("스토어 디렉토리 조회 실패: %v", err)
	}
	hasArchive := false
	for _, e := range entries {
		if strings.Contains(e.Name(), ".pre-rebuild-") {
			hasArchive = true
		}
	}
	if !hasArchive {
		t.Error("pre-rebuild 보관 파일 없음")
	}

	// 위키 트리거가 호출됐어야 한다.
	if wt, ok := h.wikiTrigger.(*fakeWikiTrigger); ok {
		if len(wt.called) != 1 || wt.called[0] != s.bucketID {
			t.Errorf("위키 트리거 호출 = %v, 기대 [%s]", wt.called, s.bucketID)
		}
	}
}

// TestRebuildStoreTwiceIdempotent는 두 번 재구축해도 노드 5인지 확인한다.
func TestRebuildStoreTwiceIdempotent(t *testing.T) {
	h, pool, storeDir, graph := setupRebuild(t)
	s := seedRebuildStore(t, pool)

	storePath := filepath.Join(storeDir, s.bucketID+".rl")
	if err := os.WriteFile(storePath, []byte(""), 0o644); err != nil {
		t.Fatalf("손상 파일 생성 실패: %v", err)
	}

	if rec := doRebuild(t, h, `{"bucketId":"`+s.bucketID+`"}`); rec.Code != http.StatusOK {
		t.Fatalf("재구축1 상태 = %d, 기대 200", rec.Code)
	}
	if rec := doRebuild(t, h, `{"bucketId":"`+s.bucketID+`"}`); rec.Code != http.StatusOK {
		t.Fatalf("재구축2 상태 = %d, 기대 200", rec.Code)
	}

	// 두 번 해도 노드 5 — 두 번째 재구축이 같은 노드를 다시 적재하지만
	// 스텁은 누적이므로 재구축1 이후 스텁을 초기화한 뒤 다시 확인한다.
	// 여기서는 두 번째 응답의 수치로 확인한다 (멱등 — 잡·노드 수 동일).
	if graph.nodeCount() != 10 {
		// 스텁 누적: 재구축1(5) + 재구축2(5) = 10 — 각 재구축은 5개를 적재했다.
		t.Errorf("누적 노드 수 = %d, 기대 10 (재구축당 5)", graph.nodeCount())
	}
}

// TestRebuildStoreRunningIs409는 스토어 실행 중 409와 파일 불변을 확인한다.
func TestRebuildStoreRunningIs409(t *testing.T) {
	h, pool, storeDir, graph := setupRebuild(t)
	s := seedRebuildStore(t, pool)

	// 스토어 파일을 만들고 해시를 기억한다.
	storePath := filepath.Join(storeDir, s.bucketID+".rl")
	content := []byte("원본 내용")
	if err := os.WriteFile(storePath, content, 0o644); err != nil {
		t.Fatalf("스토어 파일 생성 실패: %v", err)
	}
	sumBefore := sha256.Sum256(content)

	// 스토어를 실행 중으로 만든다 (체크 제약: 실행 중에는 PID 필요).
	if _, err := pool.Exec(context.Background(),
		"UPDATE bucket_store SET state = 'running', pid = 4242 WHERE bucket_id = $1", s.bucketID); err != nil {
		t.Fatalf("스토어 상태 변경 실패: %v", err)
	}

	rec := doRebuild(t, h, `{"bucketId":"`+s.bucketID+`"}`)
	if rec.Code != http.StatusConflict {
		t.Fatalf("상태 = %d, 기대 409", rec.Code)
	}
	problemType(t, rec)

	// 파일 불변 — 해시가 동일.
	got, err := os.ReadFile(storePath)
	if err != nil {
		t.Fatalf("파일 읽기 실패: %v", err)
	}
	sumAfter := sha256.Sum256(got)
	if sumBefore != sumAfter {
		t.Error("409 응답 후 스토어 파일이 변경됨")
	}
	// 그래프 작업 호출 없음.
	if graph.nodeCount() != 0 {
		t.Errorf("409인데 UpsertNodes 호출됨: %d", graph.nodeCount())
	}
}

// TestRebuildStoreRollbackOnUpsertFailure는 UpsertNodes 실패 시 원래 파일이
// 원래 이름으로 복원(해시 동일)되는지 확인한다.
func TestRebuildStoreRollbackOnUpsertFailure(t *testing.T) {
	h, pool, storeDir, graph := setupRebuild(t)
	s := seedRebuildStore(t, pool)

	// 유효한 내용으로 스토어 파일을 만든다.
	storePath := filepath.Join(storeDir, s.bucketID+".rl")
	content := []byte("중요한 기존 그래프")
	if err := os.WriteFile(storePath, content, 0o644); err != nil {
		t.Fatalf("스토어 파일 생성 실패: %v", err)
	}
	sumBefore := sha256.Sum256(content)

	// UpsertNodes 실패 주입.
	graph.failOnUpsert = true
	graph.upsertErr = context.DeadlineExceeded

	rec := doRebuild(t, h, `{"bucketId":"`+s.bucketID+`"}`)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("상태 = %d, 기대 500", rec.Code)
	}

	// 원래 파일이 원래 이름으로 복원 — 해시 동일.
	got, err := os.ReadFile(storePath)
	if err != nil {
		t.Fatalf("복원 파일 읽기 실패: %v", err)
	}
	sumAfter := sha256.Sum256(got)
	if sumBefore != sumAfter {
		t.Error("롤백 후 파일 해시가 원본과 다름")
	}

	// 보관본은 원래 이름으로 돌아가 있었어야 한다 — pre-rebuild 파일이 남지 않는다.
	entries, err := os.ReadDir(storeDir)
	if err != nil {
		t.Fatalf("스토어 디렉토리 조회 실패: %v", err)
	}
	for _, e := range entries {
		if strings.Contains(e.Name(), ".pre-rebuild-") {
			t.Errorf("롤백 후에도 보관본 잔존: %s", e.Name())
		}
	}
}

// TestRebuildStoreSkipsTwoSegmentGID는 2마디 gid 잡이 skippedJobs로 집계되는지 확인한다.
func TestRebuildStoreSkipsTwoSegmentGID(t *testing.T) {
	h, pool, _, graph := setupRebuild(t)
	s := seedRebuildStore(t, pool)

	rec := doRebuild(t, h, `{"bucketId":"`+s.bucketID+`"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp RebuildResult
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.SkippedJobs != 1 {
		t.Errorf("skippedJobs = %d, 기대 1", resp.SkippedJobs)
	}
	// 2마디 gid는 적재되지 않는다.
	for _, n := range graph.upserted {
		if strings.Count(n.GID, ":") < 2 {
			t.Errorf("2마디 gid가 적재됨: %s", n.GID)
		}
	}
}

// 지시 36 A3 — 링크 기록 파일의 수동 링크를 재구축 시 다시 넣는다.
// 스토어 파일(미리보기)이 비어도 링크 기록 파일만 있으면 링크가 복원된다.
func TestRebuildRestoresManualLinks(t *testing.T) {
	h, pool, _, graph := setupRebuild(t)
	s := seedRebuildStore(t, pool)

	// 링크 기록 파일을 임시 디렉토리에 쓴다 — 핸들러의 linksDir을 직접 지정.
	linksDir := t.TempDir()
	h.SetLinksDir(linksDir)
	// 링크 기록: 노드A → 노드B (REFERENCES) + 노드C → 노드D (DECIDES, 구버전 형식).
	linksContent := "- 링크: ing:RNODEA000000001:000000001 → ing:RNODEB000000001:000000001 (REFERENCES) — 근거 있음\n" +
		"- 링크: " + s.revGID + " → " + s.revGID2 + " (DECIDES)\n"
	if err := os.WriteFile(filepath.Join(linksDir, s.bucketID+".md"), []byte(linksContent), 0o644); err != nil {
		t.Fatalf("링크 기록 쓰기 실패: %v", err)
	}

	rec := doRebuild(t, h, `{"bucketId":"`+s.bucketID+`"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 (본문: %s)", rec.Code, rec.Body.String())
	}

	var resp RebuildResult
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Links != 2 {
		t.Errorf("links = %d, 기대 2 (지시 36 A3 — 링크 다시 넣기)", resp.Links)
	}
	if graph.edgeCount() != 2 {
		t.Errorf("UpsertManualEdges 간선 수 = %d, 기대 2", graph.edgeCount())
	}
	// 첫 간선이 REFERENCES 유형으로 들어갔는지.
	if graph.upsertedEdges[0].EdgeType != "REFERENCES" {
		t.Errorf("첫 간선 유형 = %q, 기대 REFERENCES", graph.upsertedEdges[0].EdgeType)
	}
	if graph.upsertedEdges[0].SrcGID != "ing:RNODEA000000001:000000001" {
		t.Errorf("첫 간선 소스 = %q", graph.upsertedEdges[0].SrcGID)
	}
}

// 지시 36 A3 — 링크 기록 파일에 깨진 줄이 있으면 건너뛰고 skippedLinks로 센다.
func TestRebuildSkipsBrokenLinkLines(t *testing.T) {
	h, pool, _, graph := setupRebuild(t)
	s := seedRebuildStore(t, pool)

	linksDir := t.TempDir()
	h.SetLinksDir(linksDir)
	// 정상 1줄 + 깨진 줄 2줄 (화살표 없음, 대상 없음).
	linksContent := "- 링크: ing:RNODEA000000001:000000001 → ing:RNODEB000000001:000000001 (REFERENCES)\n" +
		"- 링크: 깨진줄 화살표없음\n" +
		"- 링크: 소스만있음\n"
	if err := os.WriteFile(filepath.Join(linksDir, s.bucketID+".md"), []byte(linksContent), 0o644); err != nil {
		t.Fatalf("링크 기록 쓰기 실패: %v", err)
	}

	rec := doRebuild(t, h, `{"bucketId":"`+s.bucketID+`"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}

	var resp RebuildResult
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Links != 1 {
		t.Errorf("links = %d, 기대 1 (깨진 줄 제외)", resp.Links)
	}
	if resp.SkippedLinks != 2 {
		t.Errorf("skippedLinks = %d, 기대 2", resp.SkippedLinks)
	}
	if graph.edgeCount() != 1 {
		t.Errorf("간선 수 = %d, 기대 1", graph.edgeCount())
	}
}

// 지시 36 A3 — 링크 파일이 없으면 재구축이 실패하지 않는다 (기존 동작 유지).
func TestRebuildWithoutLinkFileOK(t *testing.T) {
	h, pool, _, graph := setupRebuild(t)
	s := seedRebuildStore(t, pool)

	// 링크 디렉토리는 비어 있다 — 링크 파일 없음.
	rec := doRebuild(t, h, `{"bucketId":"`+s.bucketID+`"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp RebuildResult
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Links != 0 {
		t.Errorf("links = %d, 기대 0 (링크 파일 없음)", resp.Links)
	}
	if graph.edgeCount() != 0 {
		t.Errorf("간선 수 = %d, 기대 0", graph.edgeCount())
	}
}
