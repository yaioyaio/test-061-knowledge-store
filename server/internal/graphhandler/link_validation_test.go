package graphhandler

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// 지시 35 서버 결함 재현 테스트.
// 대상: 수동 링크 생성(자기 자신·중복 거부), 백링크 조회 실동작.
// 재현 결과(수정 전): 자기 자신 링크 201 허용, 중복 링크 201 허용. 백링크·링크 쿼리는 정상.

// requireRelate는 relate CLI가 없으면 스킵한다 (기존 테스트와 동일 정책).
func requireRelate(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("relate"); err != nil {
		if _, err2 := os.Stat("/opt/homebrew/bin/relate"); err2 != nil {
			t.Skip("relate CLI 없음 — 스킵")
		}
	}
}

// newLinkTestHandler는 임시 스토어·링크 디렉토리를 가진 핸들러를 만든다.
// 링크 파일 기록 위치(ws-local/links)를 임시 디렉토리로 바꿔 테스트가 저장소를 더럽히지 않게 한다.
func newLinkTestHandler(t *testing.T) (*Handler, string) {
	t.Helper()
	storeDir := t.TempDir()
	stores := graphstore.NewStoreManager(storeDir, 5*time.Second)
	svc := &dummyBucketService{buckets: []BucketInfo{
		{ID: "test", Name: "링크 테스트 버킷"},
	}}
	h := New(stores, logging.WithWriter(nil), svc, nil)
	// 링크 디렉토리는 전역 변수 linksDir — 테스트가 저장소 루트의 실제 파일을 건드리지 않게
	// 임시 경로로 바꾼다 (개별 테스트에서 오버라이드).
	return h, storeDir
}

// createLinkRequest는 CreateLink 호출을 구성한다 (gid는 chi 라우트 파라미터).
func createLinkRequest(sourceGID, body string) *http.Request {
	req := httptest.NewRequest(http.MethodPost, "/nodes/"+sourceGID+"/links", bytes.NewBufferString(body))
	req.Header.Set("Content-Type", "application/json")
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", sourceGID)
	return req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
}

// TestCreateLinkSelfRejected는 자기 자신으로의 링크 거부(400/422)를 검증한다 (지시 35).
// 재현 결과: 서버는 검증을 하지 않아 201을 돌려준다 — 자기 자신 링크로 사이클이 생긴다.
func TestCreateLinkSelfRejected(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, _ := newLinkTestHandler(t)

	gid := "ws1:test:node1"
	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(gid, `{"targetGid":"`+gid+`","linkType":"REFERENCES"}`))

	if rec.Code == http.StatusCreated {
		t.Fatalf("자기 자신 링크가 201로 허용됨 — 서버 결함: 자기 자신 링크 거부 없음 (상태 %d)", rec.Code)
	}
	if rec.Code != http.StatusBadRequest && rec.Code != http.StatusUnprocessableEntity {
		t.Errorf("자기 자신 링크 상태 = %d, 기대 400 또는 422", rec.Code)
	}
}

// 링크 기록 파일을 임시 디렉토리로 격리한다 — 저장소 루트의 실제 링크 파일을 쓰지 않는다.
// 결함 수정 전에는 첫 생성이 이미 기록된 파일과 겹쳐 409가 나므로 격리가 필수다.
func isolatedLinks(t *testing.T) string {
	t.Helper()
	tmp := t.TempDir()
	orig := defaultLinksDir
	defaultLinksDir = tmp
	t.Cleanup(func() { defaultLinksDir = orig })
	return tmp
}

// TestCreateLinkDuplicateRejected는 중복 링크 거부(409)를 검증한다 (지시 35).
// 재현 결과: 같은 소스·대상·유형 링크가 이미 있어도 201을 돌려준다.
// 지시 36 A2: 노드 존재 검증이 추가되어 소스·대상 노드가 스토어에 있어야 한다.
func TestCreateLinkDuplicateRejected(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, storeDir := newLinkTestHandler(t)
	seedLinkNodes(t, storeDir)

	sourceGID := "ws1:test:node1"
	targetGID := "ws1:test:node2"
	body := `{"targetGid":"` + targetGID + `","linkType":"REFERENCES"}`

	// 첫 링크 생성 — 이 시점부터는 성공해야 한다 (검증 도입 후에도 유지).
	rec1 := httptest.NewRecorder()
	h.CreateLink(rec1, createLinkRequest(sourceGID, body))
	if rec1.Code != http.StatusCreated {
		t.Fatalf("첫 링크 생성 상태 = %d, 기대 201 (결함 수정 전제 실패)", rec1.Code)
	}

	// 중복 링크 — 409 기대.
	rec2 := httptest.NewRecorder()
	h.CreateLink(rec2, createLinkRequest(sourceGID, body))
	if rec2.Code != http.StatusConflict {
		t.Errorf("중복 링크 상태 = %d, 기대 409 — 서버 결함: 중복 링크 거부 없음", rec2.Code)
	}
}

// TestBacklinksQueryRealStore는 백링크 쿼리가 실제 그래프에서 조회되는지 검증한다 (지시 35).
// 간선 a-REFERENCES->b가 있는 스토어에서 b의 백링크로 a가 나와야 한다.
func TestBacklinksQueryRealStore(t *testing.T) {
	requireRelate(t)
	dir := t.TempDir()
	storePath := filepath.Join(dir, "test.rl")
	ctx := context.Background()

	setup := exec.CommandContext(ctx, "relate", "query",
		"--database", storePath,
		"CREATE (a:Node {gid: 'ws1:test:n1', name: '노드1', type: 'Decision'}), (b:Node {gid: 'ws1:test:n2', name: '노드2', type: 'Concept'}) CREATE (a)-[:REFERENCES]->(b)")
	if out, err := setup.CombinedOutput(); err != nil {
		t.Fatalf("스토어 생성 실패: %v — %s", err, out)
	}

	m := graphstore.NewStoreManager(dir, 5*time.Second)
	results, err := m.Query(ctx, "test", "backlinks", map[string]any{
		"gid":   "ws1:test:n2",
		"limit": 50,
	})
	if err != nil {
		t.Fatalf("백링크 쿼리 실패: %v", err)
	}

	if len(results) == 0 {
		t.Fatal("백링크 0건 — 서버 결함: 백링크 쿼리가 동작하지 않음")
	}
	if results[0].GID != "ws1:test:n1" {
		t.Errorf("백링크 소스 = %q, 기대 %q", results[0].GID, "ws1:test:n1")
	}
	if results[0].EdgeType != "REFERENCES" {
		t.Errorf("백링크 간선 타입 = %q, 기대 REFERENCES", results[0].EdgeType)
	}
}

// TestLinksQueryRealStore는 나가는 링크 쿼리 실동작을 검증한다 (화면 17 링크 섹션 전제).
func TestLinksQueryRealStore(t *testing.T) {
	requireRelate(t)
	dir := t.TempDir()
	storePath := filepath.Join(dir, "test.rl")
	ctx := context.Background()

	setup := exec.CommandContext(ctx, "relate", "query",
		"--database", storePath,
		"CREATE (a:Node {gid: 'ws1:test:n1', name: '노드1', type: 'Decision'}), (b:Node {gid: 'ws1:test:n2', name: '노드2', type: 'Concept'}) CREATE (a)-[:REFERENCES]->(b)")
	if out, err := setup.CombinedOutput(); err != nil {
		t.Fatalf("스토어 생성 실패: %v — %s", err, out)
	}

	m := graphstore.NewStoreManager(dir, 5*time.Second)
	results, err := m.Query(ctx, "test", "links", map[string]any{
		"gid":   "ws1:test:n1",
		"limit": 50,
	})
	if err != nil {
		t.Fatalf("링크 쿼리 실패: %v", err)
	}
	if len(results) == 0 {
		t.Fatal("나가는 링크 0건 — 서버 결함: 링크 쿼리가 동작하지 않음")
	}
	if results[0].GID != "ws1:test:n2" {
		t.Errorf("링크 대상 = %q, 기대 %q", results[0].GID, "ws1:test:n2")
	}
}

// TestCreateLinkDuplicateDifferentTypeOK는 같은 소스·대상이지만 다른 유형이면 허용되는지 확인한다.
// 중복 판정은 (소스, 대상, 유형) 조합이어야 한다 — 유형이 다르면 다른 링크다.
// 지시 36 A2: 노드 존재 검증 전제 — 소스·대상 노드를 스토어에 심는다.
func TestCreateLinkDuplicateDifferentTypeOK(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, storeDir := newLinkTestHandler(t)
	seedLinkNodes(t, storeDir)

	sourceGID := "ws1:test:node1"
	targetGID := "ws1:test:node2"

	rec1 := httptest.NewRecorder()
	h.CreateLink(rec1, createLinkRequest(sourceGID, `{"targetGid":"`+targetGID+`","linkType":"REFERENCES"}`))
	if rec1.Code != http.StatusCreated {
		t.Fatalf("첫 링크 상태 = %d, 기대 201", rec1.Code)
	}

	rec2 := httptest.NewRecorder()
	h.CreateLink(rec2, createLinkRequest(sourceGID, `{"targetGid":"`+targetGID+`","linkType":"DECIDES"}`))
	if rec2.Code != http.StatusCreated {
		t.Errorf("유형이 다른 링크 상태 = %d, 기대 201 (중복 판정은 소스·대상·유형 조합)", rec2.Code)
	}
}

// 중복 판정 근거: 링크 기록 파일에 이미 같은 (소스, 대상, 유형) 줄이 있으면 중복이다.
// 링크는 원본 마크다운({버킷ID}.md)에 기록되는 방식이므로 이 파일이 상태 원본이다.
// 지시 36 A2: 노드 존재 검증 전제 — 소스·대상 노드를 스토어에 심는다.
func TestDuplicateDetectionUsesLinkFile(t *testing.T) {
	requireRelate(t)

	tmpLinks := isolatedLinks(t)
	h, storeDir := newLinkTestHandler(t)
	seedLinkNodes(t, storeDir)
	sourceGID := "ws1:test:node1"
	targetGID := "ws1:test:node2"

	// 첫 생성 — 성공하고 파일에 한 줄이 생긴다.
	rec1 := httptest.NewRecorder()
	h.CreateLink(rec1, createLinkRequest(sourceGID, `{"targetGid":"`+targetGID+`","linkType":"REFERENCES"}`))
	if rec1.Code != http.StatusCreated {
		t.Fatalf("첫 링크 상태 = %d, 기대 201", rec1.Code)
	}

	data, err := os.ReadFile(filepath.Join(tmpLinks, "test.md"))
	if err != nil {
		t.Fatalf("링크 파일 읽기 실패: %v", err)
	}
	if !bytes.Contains(data, []byte("REFERENCES")) {
		t.Errorf("링크 파일에 유형 미기록: %q", data)
	}

	// 중복 생성 — 409, 파일은 그대로 한 줄.
	rec2 := httptest.NewRecorder()
	h.CreateLink(rec2, createLinkRequest(sourceGID, `{"targetGid":"`+targetGID+`","linkType":"REFERENCES"}`))
	if rec2.Code != http.StatusConflict {
		t.Errorf("중복 링크 상태 = %d, 기대 409", rec2.Code)
	}
	data2, _ := os.ReadFile(filepath.Join(tmpLinks, "test.md"))
	if bytes.Count(data2, []byte("REFERENCES")) != 1 {
		t.Errorf("중복 요청 후 파일 줄 수 = %d, 기대 1 (거부됐으면 기록 없음)", bytes.Count(data2, []byte("REFERENCES")))
	}

	// 유형이 다르면 다른 링크 — 201.
	rec3 := httptest.NewRecorder()
	h.CreateLink(rec3, createLinkRequest(sourceGID, `{"targetGid":"`+targetGID+`","linkType":"DECIDES"}`))
	if rec3.Code != http.StatusCreated {
		t.Errorf("유형 다른 링크 상태 = %d, 기대 201", rec3.Code)
	}
}

// 자기 자신 거부는 상태 코드로만 보지 않는다 — 링크 파일에 아무것도 쓰지 않아야 한다.
func TestSelfLinkLeavesNoRecord(t *testing.T) {
	requireRelate(t)
	tmpLinks := isolatedLinks(t)
	h, _ := newLinkTestHandler(t)
	gid := "ws1:test:node1"

	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(gid, `{"targetGid":"`+gid+`","linkType":"REFERENCES"}`))
	if rec.Code == http.StatusCreated {
		t.Fatalf("자기 자신 링크가 201로 허용됨 — 상태 %d", rec.Code)
	}

	entries, _ := os.ReadDir(tmpLinks)
	if len(entries) != 0 {
		t.Errorf("자기 자신 링크 거부에도 파일 생성됨: %d개", len(entries))
	}
}

// 응답 본문 JSON 확인용 — 결함 수정 후 문제 코드 검증을 위해 사용.
var _ = json.Unmarshal
