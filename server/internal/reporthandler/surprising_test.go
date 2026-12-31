// 지시 38 D-30 — 놀라운 연결(서로 다른 커뮤니티를 잇는 간선) 계산 테스트.
// 요구사항 R-VIS-5 원문: "그래프 리포트: 핵심 개념·서브시스템·놀라운 연결·추천 질문
// 대시보드를 제공한다 (부록 C N18, 선택)."
// 결정 D-30: '놀라운 연결'은 LLM 없이 그래프에서 계산한다 — 커뮤니티 2개를 잇는 간선을
// 고르고, 신뢰도 표기가 INFERRED인 것을 먼저, 그다음 양 끝 차수 합이 작은 순으로 최대 10개.
// 항목은 "라벨A — 라벨B (간선 유형)" 문자열. AMBIGUOUS 노드와 외부 참조는 제외.
// '추천 질문'은 LLM이 있어야 하므로 만들지 않는다 — 빈 배열 + meta.questionsSupported=false.

package reporthandler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// fakeReportStore는 리포트 파생용 그래프 스텁이다 — 인메모리 노드·간선.
// 실제 핸들러(Report)가 부르는 인터페이스(GraphStore)를 구현한다.
type fakeReportStore struct {
	nodes map[string][]graphstore.NodeResult // 버킷 → 노드
	edges map[string][]graphstore.EdgeResult // 버킷 → 간선
}

func (f *fakeReportStore) Query(_ context.Context, bucketID, viewName string, _ map[string]any) ([]graphstore.NodeResult, error) {
	if viewName != "all_nodes" {
		return nil, nil
	}
	return f.nodes[bucketID], nil
}

func (f *fakeReportStore) ListEdges(_ context.Context, bucketID string) ([]graphstore.EdgeResult, error) {
	return f.edges[bucketID], nil
}

// GetStats는 지시 431 (나) — 노드 수 칸(nodeTotal)이 쓰는 집계 스텁이다.
// 스텁이 든 노드 수를 그대로 돌려준다 (전체 합계 — limit 200 절단 없음).
func (f *fakeReportStore) GetStats(_ context.Context, bucketID string) (*graphstore.Stats, error) {
	return &graphstore.Stats{NodeCount: int64(len(f.nodes[bucketID]))}, nil
}

// reportResponseTest는 리포트 응답에서 놀라운 연결·질문만 꺼낸다.
func reportResponseTest(t *testing.T, rec *httptest.ResponseRecorder) (surprising []string, questions []string, meta map[string]any) {
	t.Helper()
	var resp struct {
		SurprisingLinks []string       `json:"surprisingLinks"`
		Questions       []string       `json:"questions"`
		Meta            map[string]any `json:"meta"`
	}
	if err := jsonUnmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("응답 파싱 실패: %v — 본문: %s", err, rec.Body.String())
	}
	return resp.SurprisingLinks, resp.Questions, resp.Meta
}

// ownBucketID는 이 테스트 전용 버킷을 만들어 그 ID를 돌려준다 (지시 77 D-63 (다)).
//
// 예전에는 이 자리에 활성 버킷을 DB에서 읽는 헬퍼가 있었고 하나도 없으면 t.Skip했다 —
// 활성 버킷 수는 다른 통합 테스트가 만들고·아카이브하는 전역 값이라 이 테스트가 무엇을
// 할지 남의 상태가 정했다. 지시 68 D-54(대상 없으면 건너뛰는 테스트 금지)에 어긋난다.
// 이제 자기가 버킷을 하나 만들어 쓰고 t.Cleanup으로 그 행만 지운다 — 남의 행을 지우지
// 않는다. 핸들러는 DB의 활성 버킷 목록을 읽으므로 그 목록에 자기 버킷이 들어 있어야 한다.
//
// 버킷 ID는 'bkt-' + 크록포드 26자(스키마 CHECK 제약). 실행마다 새로 만들므로 이름이
// 겹치지 않고, 매 실행의 식별자 전체가 이름에 들어간다(지시 55 D-41 세칙 ①).
// 준비 실패는 건너뛰지 않고 실패시킨다.
func ownBucketID(t *testing.T, pool *pgxpool.Pool) string {
	t.Helper()

	bucketID := "bkt-" + ulid.New()
	var workspaceID string
	if err := pool.QueryRow(context.Background(),
		"SELECT id FROM workspace LIMIT 1").Scan(&workspaceID); err != nil {
		t.Fatalf("워크스페이스 조회 실패 — 버킷을 만들 수 없다: %v", err)
	}
	if _, err := pool.Exec(context.Background(),
		`INSERT INTO bucket (id, workspace_id, name, state, sort_order)
		 VALUES ($1, $2, $3, 'active', 999)`,
		bucketID, workspaceID, "리포트 테스트 버킷-"+bucketID[4:12]); err != nil {
		t.Fatalf("테스트 버킷 생성 실패 (%s): %v", bucketID, err)
	}
	t.Cleanup(func() {
		if _, err := pool.Exec(context.Background(),
			"DELETE FROM bucket WHERE id = $1", bucketID); err != nil {
			t.Errorf("테스트 버킷 정리 실패 (%s): %v", bucketID, err)
		}
	})
	return bucketID
}

// 한 버킷에 노드 4개·간선을 심고 핸들러를 돌려준다.
// 커뮤니티 분할은 핸들러가 Louvain으로 계산한다 — 두 개의 분리된 연결 묶음을 만들어
// 서로 다른 커뮤니티가 자연스럽게 생기게 한다.
//
//	묶음 1: c1a —(REFERENCES)— c1b
//	묶음 2: c2a —(DECIDES)— c2b
//
// 묶음 사이의 다리는 c1b —(REFERENCES, INFERRED)— c2a (놀라운 연결 후보).
func reportFixture(t *testing.T) *Handler {
	t.Helper()
	pool := testPool(t)
	bkt := ownBucketID(t, pool)

	nodes := map[string][]graphstore.NodeResult{
		bkt: {
			{GID: "ws1:" + bkt + ":c1a", Label: "개념1A", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
			{GID: "ws1:" + bkt + ":c1b", Label: "개념1B", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
			{GID: "ws1:" + bkt + ":c2a", Label: "개념2A", Type: "Function", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
			{GID: "ws1:" + bkt + ":c2b", Label: "개념2B", Type: "Function", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
		},
	}
	edges := map[string][]graphstore.EdgeResult{
		bkt: {
			{SrcGID: "ws1:" + bkt + ":c1a", DstGID: "ws1:" + bkt + ":c1b", EdgeType: "REFERENCES"},
			{SrcGID: "ws1:" + bkt + ":c2a", DstGID: "ws1:" + bkt + ":c2b", EdgeType: "DECIDES"},
			{SrcGID: "ws1:" + bkt + ":c1b", DstGID: "ws1:" + bkt + ":c2a", EdgeType: "REFERENCES"},
		},
	}
	return New(pool, newLogger(), &fakeReportStore{nodes: nodes, edges: edges})
}

// callReport는 리포트 핸들러를 호출한다.
func callReport(t *testing.T, h *Handler) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/report", nil)
	h.Report(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("리포트 상태 = %d, 기대 200 — 본문: %s", rec.Code, rec.Body.String())
	}
	return rec
}

// TestSurprisingLinksCrossCommunity는 커뮤니티 2개를 잇는 간선이
// 놀라운 연결로 나오는지 확인한다 (지시 38 D-30).
func TestSurprisingLinksCrossCommunity(t *testing.T) {
	h := reportFixture(t)
	surprising, _, _ := reportResponseTest(t, callReport(t, h))

	if len(surprising) == 0 {
		t.Fatal("놀라운 연결이 비어 있다 — 서로 다른 커뮤니티를 잇는 간선이 잡혀야 한다")
	}
	found := false
	for _, s := range surprising {
		// 형식: "라벨A — 라벨B (간선 유형)"
		if s == "개념1B — 개념2A (REFERENCES)" {
			found = true
		}
	}
	if !found {
		t.Errorf("커뮤니티 경계 간선(개념1B — 개념2A)이 없음 — 실제: %v", surprising)
	}
	// 같은 커뮤니티 안 간선은 놀라운 연결이 아니다.
	for _, s := range surprising {
		if s == "개념1A — 개념1B (REFERENCES)" || s == "개념2A — 개념2B (DECIDES)" {
			t.Errorf("같은 커뮤니티 간선이 놀라운 연결에 포함됨: %s", s)
		}
	}
}

// TestSurprisingLinksPrefersInferred는 INFERRED 표기 간선이 먼저 나오는지 확인한다.
func TestSurprisingLinksPrefersInferred(t *testing.T) {
	pool := testPool(t)
	bkt := ownBucketID(t, pool)
	g := func(n string) string { return "ws1:" + bkt + ":" + n }

	store := &fakeReportStore{
		nodes: map[string][]graphstore.NodeResult{
			bkt: {
				{GID: g("a1"), Label: "A1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
				{GID: g("b1"), Label: "B1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
				{GID: g("c1"), Label: "C1", Type: "Function", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
				{GID: g("d1"), Label: "D1", Type: "Function", ConfidenceTag: "INFERRED", Confidence: 0.5},
			},
		},
		edges: map[string][]graphstore.EdgeResult{
			bkt: {
				// 경계 후보 2개 — 아래는 커뮤니티를 가르는 다리.
				{SrcGID: g("b1"), DstGID: g("c1"), EdgeType: "REFERENCES"},
				{SrcGID: g("a1"), DstGID: g("d1"), EdgeType: "DECIDES"},
				// 커뮤니티 형성 — a1·b1 묶음, c1·d1 묶음.
				{SrcGID: g("a1"), DstGID: g("b1"), EdgeType: "REFERENCES"},
				{SrcGID: g("c1"), DstGID: g("d1"), EdgeType: "REFERENCES"},
			},
		},
	}
	h := New(pool, newLogger(), store)

	surprising, _, _ := reportResponseTest(t, callReport(t, h))
	if len(surprising) == 0 {
		t.Fatal("놀라운 연결이 비어 있다 — 커뮤니티 경계 간선이 잡혀야 한다")
	}
	// INFERRED(d1) 끝점을 잇는 간선이 먼저 나와야 한다 (차수 합보다 우선).
	if surprising[0] != "A1 — D1 (DECIDES)" {
		t.Errorf("첫 항목 = %q, 기대 \"A1 — D1 (DECIDES)\" (INFERRED 우선) — 전체: %v",
			surprising[0], surprising)
	}
}

// TestSurprisingLinksEmptyGraph는 간선이 없는 그래프에서 빈 배열인지 확인한다.
func TestSurprisingLinksEmptyGraph(t *testing.T) {
	pool := testPool(t)
	bkt := ownBucketID(t, pool)

	store := &fakeReportStore{
		nodes: map[string][]graphstore.NodeResult{
			bkt: {
				{GID: "ws1:" + bkt + ":x1", Label: "고립", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
			},
		},
		edges: map[string][]graphstore.EdgeResult{bkt: {}},
	}
	h := New(pool, newLogger(), store)

	surprising, questions, meta := reportResponseTest(t, callReport(t, h))
	if len(surprising) != 0 {
		t.Errorf("간선 없는 그래프인데 놀라운 연결 = %v", surprising)
	}
	// 추천 질문 — LLM 필요, 미지원이므로 빈 배열 + 플래그.
	if len(questions) != 0 {
		t.Errorf("추천 질문이 있는데 빈 배열이어야 한다: %v", questions)
	}
	if supported, ok := meta["questionsSupported"]; !ok || supported != false {
		t.Errorf("meta.questionsSupported = %v (없음 또는 true), 기대 false", supported)
	}
}

// TestSurprisingLinksExcludesAmbiguous는 AMBIGUOUS 노드가 제외되는지 확인한다.
func TestSurprisingLinksExcludesAmbiguous(t *testing.T) {
	pool := testPool(t)
	bkt := ownBucketID(t, pool)
	g := func(n string) string { return "ws1:" + bkt + ":" + n }

	store := &fakeReportStore{
		nodes: map[string][]graphstore.NodeResult{
			bkt: {
				{GID: g("a1"), Label: "A1", Type: "Concept", ConfidenceTag: "AMBIGUOUS", Confidence: 0.3},
				{GID: g("b1"), Label: "B1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
				{GID: g("c1"), Label: "C1", Type: "Function", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
			},
		},
		edges: map[string][]graphstore.EdgeResult{
			bkt: {
				{SrcGID: g("a1"), DstGID: g("b1"), EdgeType: "REFERENCES"},
				{SrcGID: g("b1"), DstGID: g("c1"), EdgeType: "DECIDES"},
			},
		},
	}
	h := New(pool, newLogger(), store)

	surprising, _, _ := reportResponseTest(t, callReport(t, h))
	for _, s := range surprising {
		if contains(s, "A1") {
			t.Errorf("AMBIGUOUS 노드(A1)가 놀라운 연결에 포함됨: %s", s)
		}
	}
}

// TestSurprisingLinksExcludesExternalRef는 외부 참조(라벨 없는 끝점)가 제외되는지 확인한다.
func TestSurprisingLinksExcludesExternalRef(t *testing.T) {
	pool := testPool(t)
	bkt := ownBucketID(t, pool)
	g := func(n string) string { return "ws1:" + bkt + ":" + n }

	store := &fakeReportStore{
		nodes: map[string][]graphstore.NodeResult{
			bkt: {
				{GID: g("a1"), Label: "A1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
				{GID: g("b1"), Label: "B1", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
				// 외부 참조는 라벨이 없다 (all_nodes가 제외하므로 여기 없다).
			},
		},
		edges: map[string][]graphstore.EdgeResult{
			bkt: {
				{SrcGID: g("a1"), DstGID: "ws9:other:ext1", EdgeType: "REFERENCES"},
				{SrcGID: g("a1"), DstGID: g("b1"), EdgeType: "DECIDES"},
			},
		},
	}
	h := New(pool, newLogger(), store)

	surprising, _, _ := reportResponseTest(t, callReport(t, h))
	for _, s := range surprising {
		if contains(s, "ext1") {
			t.Errorf("외부 참조 끝점이 놀라운 연결에 포함됨: %s", s)
		}
		// 라벨이 비어 새지 않았는지 확인.
		if contains(s, "  ") || strings.HasPrefix(s, " —") || strings.HasSuffix(s, "— ") {
			t.Errorf("라벨 없는 항목이 포함됨: %q", s)
		}
	}
}

// TestSurprisingLinksMaxTen은 결과가 10개를 넘지 않는지 확인한다.
// 커뮤니티 분할(Louvain)은 작은 그래프에서 노드마다 커뮤니티가 갈라지는 특성이 있어
// 핸들러 전체 경로로 10개를 넘기기 어렵다 — 그래서 계산 함수에 커뮤니티를 직접 넣어
// 상한 동작을 확인한다 (계산 함수는 순수 함수라 같은 입력에 같은 결과를 낸다).
func TestSurprisingLinksMaxTen(t *testing.T) {
	labelOf := map[string]string{}
	confTagOf := map[string]string{}
	communityOf := map[string]int{}
	edges := []graphstore.EdgeResult{}

	// 커뮤니티 0 = a 묶음, 커뮤니티 1 = b 묶음. 경계 간선 25개 — 서로 다른 쌍이어야
	// 중복 제거 후에도 남는다 (라벨이 겹치면 같은 문장으로 접힌다).
	for i := 0; i < 25; i++ {
		name := strconv.Itoa(i)
		src, dst := "g:a"+name, "g:b"+name
		labelOf[src] = "A" + name
		labelOf[dst] = "B" + name
		confTagOf[src] = "EXTRACTED"
		confTagOf[dst] = "EXTRACTED"
		communityOf[src] = 0
		communityOf[dst] = 1
		edges = append(edges, graphstore.EdgeResult{
			SrcGID: src, DstGID: dst, EdgeType: "REFERENCES",
		})
	}

	out := surprisingLinksBetween(labelOf, confTagOf, communityOf, edges)
	t.Logf("상한 테스트 실측: 서로 다른 경계 간선 25개 → 놀라운 연결 %d개", len(out))
	if len(out) > maxSurprisingLinks {
		t.Errorf("놀라운 연결 %d개 — 상한 %d개를 넘었다", len(out), maxSurprisingLinks)
	}
	if len(out) == 0 {
		t.Error("경계 간선이 있는데 놀라운 연결이 비어 있다")
	}
	// 후보가 25개인데 상한이 걸리지 않았으면 테스트가 상한을 검증하지 못한 것이다.
	if len(out) != maxSurprisingLinks {
		t.Errorf("놀라운 연결 %d개 — 25개 후보에서 상한 %d개까지 나와야 한다", len(out), maxSurprisingLinks)
	}
}

// TestSurprisingLinksCapViaHandler는 핸들러 경로에서도 상한을 넘지 않는지 확인한다.
func TestSurprisingLinksCapViaHandler(t *testing.T) {
	h := reportFixture(t)
	surprising, _, _ := reportResponseTest(t, callReport(t, h))
	if len(surprising) > maxSurprisingLinks {
		t.Errorf("핸들러 경로에서 놀라운 연결 %d개 — 상한 초과", len(surprising))
	}
}

// ── 테스트 헬퍼 ──
// 지시 277 — 통계 카드용 meta 칸 시험. 노드 4개(A·B·C·D), 간선 A–B 하나:
// edgeTotal 1, orphanCount 2 (C·D 는 간선이 없다), communityCount 는 1 이상인 정수.
func TestReportMetaGraphCounts(t *testing.T) {
	pool := testPool(t)
	bkt := ownBucketID(t, pool)
	g := func(n string) string { return "ws1:" + bkt + ":" + n }

	store := &fakeReportStore{
		nodes: map[string][]graphstore.NodeResult{
			bkt: {
				{GID: g("a"), Label: "A", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
				{GID: g("b"), Label: "B", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
				{GID: g("c"), Label: "C", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
				{GID: g("d"), Label: "D", Type: "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9},
			},
		},
		edges: map[string][]graphstore.EdgeResult{
			bkt: {
				{SrcGID: g("a"), DstGID: g("b"), EdgeType: "REFERENCES"},
			},
		},
	}
	h := New(pool, newLogger(), store)

	_, _, meta := reportResponseTest(t, callReport(t, h))
	if v := meta["edgeTotal"]; v != float64(1) {
		t.Errorf("meta.edgeTotal = %v, 기대 1", v)
	}
	if v := meta["orphanCount"]; v != float64(2) {
		t.Errorf("meta.orphanCount = %v, 기대 2 (C·D 는 간선이 없다)", v)
	}
	if v, ok := meta["communityCount"].(float64); !ok || v < 1 || v != float64(int(v)) {
		t.Errorf("meta.communityCount = %v, 기대 1 이상인 정수", v)
	}
}

// 지시 277 — 그래프 스토어가 없으면 셋 다 0 이다.
func TestReportMetaGraphCountsNoStore(t *testing.T) {
	h := New(testPool(t), newLogger(), nil)

	_, _, meta := reportResponseTest(t, callReport(t, h))
	for _, key := range []string{"edgeTotal", "communityCount", "orphanCount"} {
		if v, ok := meta[key]; !ok || v != float64(0) {
			t.Errorf("스토어 없을 때 meta.%s = %v (없음 포함), 기대 0", key, v)
		}
	}
}

// ── 테스트 헬퍼 ──
// bktFor는 테스트마다 실제 활성 버킷 ID를 돌려준다 — 핸들러는 DB에서 버킷 목록을 읽으므로
// 스텁 키는 그 값과 일치해야 답이 있다.
func bktFor(t *testing.T) string {
	t.Helper()
	return ownBucketID(t, testPool(t))
}

// gid는 테스트 버킷에 속하는 노드 gid를 만든다.
func gid(t *testing.T, node string) string {
	t.Helper()
	return "ws1:" + bktFor(t) + ":" + node
}

// testPool은 테스트용 DB 풀을 반환한다 (연결 실패 시 스킵).
func testPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	pool, err := testdb.NewIsolatedE(t)
	if err != nil {
		t.Skipf("격리 스키마를 만들 수 없음 (스킵): %v", err)
	}
	testdb.SeedWorkspaceT(t, pool)
	return pool
}

// newLogger는 테스트용 로거다.
func newLogger() *logging.Logger { return logging.New() }

// jsonUnmarshal은 encoding/json의 Unmarshal 별칭이다.
func jsonUnmarshal(b []byte, v any) error { return json.Unmarshal(b, v) }

// contains는 부분 문자열 포함 여부를 반환한다.
func contains(s, sub string) bool { return strings.Contains(s, sub) }

// itoa는 0~9 정수를 문자로 바꾼다 (테스트 노드 이름용).
func itoa(i int) string { return string(rune('0' + i)) }

// 지시 431 (나) 시험 — 리포트의 노드 수(meta.nodeTotal)는 버킷당 limit 200 절단
// 값이 아니라 워크스페이스 전체 합계다 (개요 GetStats 와 같은 집계 — 조사 406 D4 (나)).
// 스텁의 GetStats 는 절단 없는 전체 수를, Query 는 limit 200 대로 돌려준다.
func TestReportNodeTotalIsWorkspaceSumNotLimit200(t *testing.T) {
	pool := testPool(t)
	bkt := ownBucketID(t, pool)

	// 스텁: 전체 250개 — Query(limit 200)는 200개만, GetStats 는 250.
	const total = 250
	nodes := make([]graphstore.NodeResult, 0, total)
	for i := 0; i < total; i++ {
		nodes = append(nodes, graphstore.NodeResult{
			GID:   "ws1:" + bkt + ":n" + strconv.Itoa(i),
			Label: "개념" + strconv.Itoa(i),
			Type:  "Concept", ConfidenceTag: "EXTRACTED", Confidence: 0.9,
		})
	}
	store := &limit200ReportStore{
		nodes: map[string][]graphstore.NodeResult{bkt: nodes},
	}
	h := New(pool, newLogger(), store)

	req := httptest.NewRequest(http.MethodGet, "/graph/report", nil)
	rec := httptest.NewRecorder()
	h.Report(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 (본문: %s)", rec.Code, rec.Body.String())
	}
	_, _, meta := reportResponseTest(t, rec)
	got, ok := meta["nodeTotal"].(float64)
	if !ok {
		t.Fatalf("meta.nodeTotal 이 숫자가 아니다: %v", meta["nodeTotal"])
	}
	if int(got) != total {
		t.Errorf("nodeTotal = %v, 기대 %d (버킷당 200 절단 값이 아님)", got, total)
	}
}

// limit200ReportStore는 GetStats 는 전체 수, Query 는 limit 파라미터 절단을
// 흉내낸다 — 지시 431 (나) 차이를 만들는 스텁이다.
type limit200ReportStore struct {
	nodes map[string][]graphstore.NodeResult
}

func (f *limit200ReportStore) Query(_ context.Context, bucketID, viewName string, params map[string]any) ([]graphstore.NodeResult, error) {
	if viewName != "all_nodes" {
		return nil, nil
	}
	all := f.nodes[bucketID]
	limit := 200
	if v, ok := params["limit"].(int); ok {
		limit = v
	} else if v, ok := params["limit"].(int64); ok {
		limit = int(v)
	}
	if len(all) > limit {
		return all[:limit], nil
	}
	return all, nil
}

func (f *limit200ReportStore) ListEdges(_ context.Context, _ string) ([]graphstore.EdgeResult, error) {
	return nil, nil
}

func (f *limit200ReportStore) GetStats(_ context.Context, bucketID string) (*graphstore.Stats, error) {
	return &graphstore.Stats{NodeCount: int64(len(f.nodes[bucketID]))}, nil
}
