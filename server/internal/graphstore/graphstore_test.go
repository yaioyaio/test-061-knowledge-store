package graphstore

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// TestStorePath는 스토어 경로 형식을 검증한다.
func TestStorePath(t *testing.T) {
	m := NewStoreManager("/tmp/stores", 0)
	path := m.StorePath("bkt-01J8ZK4N2R")

	if !strings.HasSuffix(path, ".rl") {
		t.Errorf("확장자 없음: %s", path)
	}
	if !strings.Contains(path, "bkt-01J8ZK4N2R") {
		t.Errorf("버킷 ID 미포함: %s", path)
	}
	if filepath.Dir(path) != "/tmp/stores" {
		t.Errorf("디렉토리 불일치: %s", filepath.Dir(path))
	}
}

// TestNewStoreManagerDefaults는 기본값을 검증한다.
func TestNewStoreManagerDefaults(t *testing.T) {
	m := NewStoreManager("", 0)

	if m.storeDir != "stores" {
		t.Errorf("기본 storeDir = %q, 기대 \"stores\"", m.storeDir)
	}
	if m.timeout != defaultTimeout {
		t.Errorf("기본 timeout = %v, 기대 %v", m.timeout, defaultTimeout)
	}
}

// TestViewNamesWhitelist은 화이트리스트 뷰 목록을 검증한다 (확정 T-1).
// 지시 28에서 tag_nodes(태그 재계산용 노드 속성 조회) 추가 — 고정 쿼리만 허용 원칙 유지.
// 지시 245에서 all_nodes_count(그래프 탐색 쪽 나눔의 전체 노드 수) 추가.
func TestViewNamesWhitelist(t *testing.T) {
	names := ViewNames()
	expected := map[string]bool{
		"search_nodes":    true,
		"count_ambiguous": true,
		"node_detail":     true,
		"neighbors":       true,
		"backlinks":       true,
		"links":           true,
		"backlinks_typed": true,
		"links_typed":     true,
		"graph_stats":     true,
		"all_nodes":       true,
		"all_nodes_count": true,
		"tag_nodes":       true,
	}

	if len(names) != len(expected) {
		t.Errorf("뷰 수 = %d, 기대 %d", len(names), len(expected))
	}
	for _, name := range names {
		if !expected[name] {
			t.Errorf("예상 밖 뷰: %s", name)
		}
	}
}

// TestQueryRejectsNonWhitelistedView는 화이트리스트 밖 뷰 거부를 검증한다.
// 원시 Cypher 중계가 막히는 것이 이 테스트의 핵심 (확정 T-1).
func TestQueryRejectsNonWhitelistedView(t *testing.T) {
	m := NewStoreManager("", 0)

	_, err := m.Query(context.Background(), "bkt-test", "raw_cypher", map[string]any{
		"q": "MATCH (n) DELETE n", // 악성 의도
	})

	if err == nil {
		t.Fatal("화이트리스트 밖 뷰가 수용됨")
	}
	if !strings.Contains(err.Error(), "화이트리스트") {
		t.Errorf("오류 메시지에 화이트리스트 언급 없음: %v", err)
	}
}

// TestQueryWithRealStore는 실제 Relate 스토어로 쿼리를 실행한다.
// 스토어가 없으면 스킵 (CI 환경 대응).
func TestQueryWithRealStore(t *testing.T) {
	if _, err := os.Stat("/opt/homebrew/bin/relate"); err != nil {
		// 다른 경로 확인
		if _, err2 := exec.LookPath("relate"); err2 != nil {
			t.Skip("relate CLI 없음 — 스킵")
		}
	}

	// 임시 스토어 생성
	dir := t.TempDir()
	storePath := filepath.Join(dir, "test.rl")

	ctx := context.Background()

	// 테스트 데이터 생성
	setup := exec.CommandContext(ctx, "relate", "query",
		"--database", storePath,
		"CREATE (n:TestNode {gid: 'ws1:test:node1', name: '테스트 노드', type: 'Decision', bucketId: 'bkt-test', confidenceTag: 'EXTRACTED', confidence: 0.95, source: 'test.md', excerpt: '테스트 발췌'})")
	if out, err := setup.CombinedOutput(); err != nil {
		t.Fatalf("스토어 생성 실패: %v — %s", err, out)
	}

	// 조회
	m := NewStoreManager(dir, 5*time.Second)
	results, err := m.Query(ctx, "test", "node_detail", map[string]any{
		"gid": "ws1:test:node1",
	})
	if err != nil {
		t.Fatalf("쿼리 실패: %v", err)
	}

	if len(results) == 0 {
		t.Fatal("결과 없음")
	}
	if results[0].GID != "ws1:test:node1" {
		t.Errorf("GID = %q, 기대 %q", results[0].GID, "ws1:test:node1")
	}
	if results[0].Label != "테스트 노드" {
		t.Errorf("Label = %q", results[0].Label)
	}
}

// TestParseResultsEmpty는 빈 출력을 검증한다.
func TestParseResultsEmpty(t *testing.T) {
	cases := []string{"", "null", `{"data":[]}`, `{"data":[],"timings":{}}`}
	for _, c := range cases {
		results, err := parseResults(c)
		if err != nil {
			t.Errorf("parseResults(%q) 오류: %v", c, err)
		}
		if results != nil {
			t.Errorf("parseResults(%q) = %v, 기대 nil", c, results)
		}
	}
}

// TestParseResultsValid는 유효한 JSON을 검증한다.
func TestParseResultsValid(t *testing.T) {
	// 표준 형식 (Relate v1.5.0 실제 출력)
	input := `{"data":[{"gid":"ws1:b:n1","label":"노드1","type":"Decision","confidenceTag":"EXTRACTED"}],"timings":{"elapsed_ms":1}}`
	results, err := parseResults(input)
	if err != nil {
		t.Fatalf("파싱 실패: %v", err)
	}
	if len(results) != 1 {
		t.Fatalf("결과 수 = %d, 기대 1", len(results))
	}
	if results[0].GID != "ws1:b:n1" {
		t.Errorf("GID = %q", results[0].GID)
	}

	// 직접 배열 형식 (호환)
	input2 := `[{"gid":"ws1:b:n2","label":"노드2"}]`
	results2, err := parseResults(input2)
	if err != nil {
		t.Fatalf("배열 형식 파싱 실패: %v", err)
	}
	if len(results2) != 1 {
		t.Fatalf("배열 결과 수 = %d, 기대 1", len(results2))
	}
}

// TestFormatParam은 파라미터 변환을 검증한다.
func TestFormatParam(t *testing.T) {
	cases := []struct {
		input    any
		expected string
	}{
		{"문자열", "문자열"},
		{42, "42"},
		{int64(100), "100"},
		{3.14, "3.14"},
		{true, "true"},
		{false, "false"},
	}
	for _, c := range cases {
		if got := formatParam(c.input); got != c.expected {
			t.Errorf("formatParam(%v) = %q, 기대 %q", c.input, got, c.expected)
		}
	}
}

// TestUpsertNodesIdempotent은 지시 23 T1 — UpsertNodes 2개 적재 후 같은 입력으로
// 다시 호출해도 노드 수 2가 유지되는지 검증한다 (멱등).
func TestUpsertNodesIdempotent(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate CLI 없음 — 스킵")
	}

	dir := t.TempDir()
	m := NewStoreManager(dir, 10*time.Second)
	ctx := context.Background()

	nodes := []NodeInput{
		{
			GID:           "ws-test:bkt-test:node-01H2ZK8S4X0000000000000001",
			Label:         "노드A",
			Kind:          "Concept",
			ConfidenceTag: "EXTRACTED",
			Confidence:    0.9,
			Source:        "a.md",
			CreatedAt:     "2026-12-28T00:00:00Z",
		},
		{
			GID:           "ws-test:bkt-test:node-01H2ZK8S4X0000000000000002",
			Label:         "노드B",
			Kind:          "Concept",
			ConfidenceTag: "AMBIGUOUS",
			Confidence:    0.4,
			Source:        "b.md",
			CreatedAt:     "2026-12-28T00:00:00Z",
		},
	}

	// 첫 적재
	if err := m.UpsertNodes(ctx, "bkt-test", nodes); err != nil {
		t.Fatalf("UpsertNodes 1차 실패: %v", err)
	}

	stats, err := m.GetStats(ctx, "bkt-test")
	if err != nil {
		t.Fatalf("GetStats 실패: %v", err)
	}
	if stats.NodeCount != 2 {
		t.Fatalf("노드 수 = %d, 기대 2", stats.NodeCount)
	}

	// 같은 입력으로 재호출 — 멱등
	if err := m.UpsertNodes(ctx, "bkt-test", nodes); err != nil {
		t.Fatalf("UpsertNodes 2차 실패: %v", err)
	}

	stats2, err := m.GetStats(ctx, "bkt-test")
	if err != nil {
		t.Fatalf("GetStats 2차 실패: %v", err)
	}
	if stats2.NodeCount != 2 {
		t.Fatalf("재호출 후 노드 수 = %d, 기대 2 (멱등 실패)", stats2.NodeCount)
	}
}

// ── 지시 64 D-50 — 잠김 재시도 단위 테스트 ────────────────────────────────
// 실행 대체: 각 연산의 내부 실행 함수(패키지 변수)를 바꿔 끼워 잠김을 주입한다.
// 실제 relate CLI·sleep 을 쓰지 않는다 — 호출 횟수만 세는다.

// withStub은 변수 fn을 tmp로.swap하고 복원 함수를 돌려준다.
func withStub[T any](t *testing.T, slot *T, tmp T) func() {
	t.Helper()
	orig := *slot
	*slot = tmp
	return func() { *slot = orig }
}

// TestPromoteRetriesOnBusy — 처음 2번은 잠김, 3번째 성공 → 호출 횟수 3.
func TestPromoteRetriesOnBusy(t *testing.T) {
	m := NewStoreManager(t.TempDir(), time.Second)
	calls := 0
	restore := withStub(t, &promoteRun, func(ctx context.Context, bucketID, gid, tag string, confidence float64, m *StoreManager) error {
		calls++
		if calls < 3 {
			return ErrStoreBusy
		}
		return nil
	})
	defer restore()

	if err := m.Promote(context.Background(), "bkt", "gid-1", "EXTRACTED", 1.0); err != nil {
		t.Fatalf("Promote 실패: %v", err)
	}
	if calls != 3 {
		t.Fatalf("호출 횟수 = %d, 기대 3", calls)
	}
}

// TestPromoteBusyExhausted — 끝까지 잠기면 ErrStoreBusy, 호출 횟수 = busyAttempts.
func TestPromoteBusyExhausted(t *testing.T) {
	m := NewStoreManager(t.TempDir(), time.Second)
	calls := 0
	restore := withStub(t, &promoteRun, func(ctx context.Context, bucketID, gid, tag string, confidence float64, m *StoreManager) error {
		calls++
		return ErrStoreBusy
	})
	defer restore()

	err := m.Promote(context.Background(), "bkt", "gid-1", "EXTRACTED", 1.0)
	if !errors.Is(err, ErrStoreBusy) {
		t.Fatalf("오류 = %v, 기대 ErrStoreBusy", err)
	}
	if calls != busyAttempts {
		t.Fatalf("호출 횟수 = %d, 기대 %d", calls, busyAttempts)
	}
}

// TestPromoteNonBusyNoRetry — 잠김이 아닌 오류는 재시도 없이 1번만 부른다.
func TestPromoteNonBusyNoRetry(t *testing.T) {
	m := NewStoreManager(t.TempDir(), time.Second)
	calls := 0
	sentinel := errors.New("실패 주입")
	restore := withStub(t, &promoteRun, func(ctx context.Context, bucketID, gid, tag string, confidence float64, m *StoreManager) error {
		calls++
		return sentinel
	})
	defer restore()

	err := m.Promote(context.Background(), "bkt", "gid-1", "EXTRACTED", 1.0)
	if !errors.Is(err, sentinel) {
		t.Fatalf("오류 = %v, 기대 주입 오류", err)
	}
	if calls != 1 {
		t.Fatalf("호출 횟수 = %d, 기대 1 (재시도 없음)", calls)
	}
}

// TestEnsureExternalRefRetries — 처음 2번은 잠김, 3번째 성공 → 호출 횟수 3.
func TestEnsureExternalRefRetries(t *testing.T) {
	m := NewStoreManager(t.TempDir(), time.Second)
	calls := 0
	restore := withStub(t, &externalRefRun, func(ctx context.Context, bucketID, srcGID, dstGID string, m *StoreManager) error {
		calls++
		if calls < 3 {
			return ErrStoreBusy
		}
		return nil
	})
	defer restore()

	if err := m.EnsureExternalRef(context.Background(), "bkt", "src", "dst"); err != nil {
		t.Fatalf("EnsureExternalRef 실패: %v", err)
	}
	if calls != 3 {
		t.Fatalf("호출 횟수 = %d, 기대 3", calls)
	}
}

// TestListEdgesRetries — 처음 2번은 잠김, 3번째 성공 → 호출 횟수 3.
func TestListEdgesRetries(t *testing.T) {
	m := NewStoreManager(t.TempDir(), time.Second)
	calls := 0
	restore := withStub(t, &edgeRowsRun, func(ctx context.Context, bucketID, query string, m *StoreManager) ([]edgeRow, error) {
		calls++
		if calls < 3 {
			return nil, ErrStoreBusy
		}
		return []edgeRow{{SrcGID: "a", DstGID: "b", EdgeType: "RELATED"}}, nil
	})
	defer restore()

	edges, err := m.ListEdges(context.Background(), "bkt")
	if err != nil {
		t.Fatalf("ListEdges 실패: %v", err)
	}
	if len(edges) != 1 {
		t.Fatalf("간선 수 = %d, 기대 1", len(edges))
	}
	if calls != 3 {
		t.Fatalf("호출 횟수 = %d, 기대 3", calls)
	}
}

// TestCountEdgesRetries — 처음 2번은 잠김, 3번째 성공 → 호출 횟수 3.
func TestCountEdgesRetries(t *testing.T) {
	m := NewStoreManager(t.TempDir(), time.Second)
	calls := 0
	restore := withStub(t, &countEdgesRun, func(ctx context.Context, bucketID string, m *StoreManager) (int64, error) {
		calls++
		if calls < 3 {
			return 0, ErrStoreBusy
		}
		return 7, nil
	})
	defer restore()

	n, err := m.CountEdges(context.Background(), "bkt")
	if err != nil {
		t.Fatalf("CountEdges 실패: %v", err)
	}
	if n != 7 {
		t.Fatalf("간선 수 = %d, 기대 7", n)
	}
	if calls != 3 {
		t.Fatalf("호출 횟수 = %d, 기대 3", calls)
	}
}

// TestCountEdgesBusyExhausted — 끝까지 잠기면 ErrStoreBusy, 호출 횟수 = busyAttempts.
func TestCountEdgesBusyExhausted(t *testing.T) {
	m := NewStoreManager(t.TempDir(), time.Second)
	calls := 0
	restore := withStub(t, &countEdgesRun, func(ctx context.Context, bucketID string, m *StoreManager) (int64, error) {
		calls++
		return 0, ErrStoreBusy
	})
	defer restore()

	_, err := m.CountEdges(context.Background(), "bkt")
	if !errors.Is(err, ErrStoreBusy) {
		t.Fatalf("오류 = %v, 기대 ErrStoreBusy", err)
	}
	if calls != busyAttempts {
		t.Fatalf("호출 횟수 = %d, 기대 %d", calls, busyAttempts)
	}
}

// TestRetryOnBusyContextCancel — 컨텍스트가 끝나면 기다리지 않고 멈춘다.
// 실제 대기를 길게 만들지 않는다 — 취소된 컨텍스트로 잠김을 주입한다.
// 첫 시도는 지연 0으로 부르고, 두 번째 시도 앞 대기에서 취소되어 멈춘다
// (세 번째는 부르지 않음) → 호출 횟수 2.
func TestRetryOnBusyContextCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel() // 이미 취소된 컨텍스트

	calls := 0
	err := retryOnBusy(ctx, func() error {
		calls++
		return ErrStoreBusy
	})
	if !errors.Is(err, ErrStoreBusy) {
		t.Fatalf("오류 = %v, 기대 ErrStoreBusy", err)
	}
	// 첫 시도는 부르고(지연 0), 두 번째 시도도 부르고(첫 대기 20ms는 취소 확인 전),
	// 두 번째 대기에서 취소되어 멈춘다 → 호출 2회, busyAttempts(6)까지 가지 않음.
	if calls != 2 {
		t.Fatalf("호출 횟수 = %d, 기대 2 (취소로 중단)", calls)
	}
}
