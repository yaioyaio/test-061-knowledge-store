// 지시 36 (A) 수동 링크의 그래프 반영 테스트.
// 요건: 링크 생성 → links/backlinks 에 나옴 / 같은 링크 재생성 409 + 간선 1개 /
// 없는 대상 gid → 404·422 + 파일 줄 없음 / 그래프 실패 주입 → 502 + 파일에 기록 +
// 재구축 시 링크 나옴 / 스토어 파일 비우고 재구축 → 수동 링크 복원 /
// 백업→링크 추가→복원 → 추가한 링크 사라짐 / 깨진 줄 건너뜀.
// 실제 작업 폴더 쓰기는 금지 — 임시 스토어·임시 링크 디렉토리만 사용한다.

package graphhandler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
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

// 지시 36 테스트용 상수 — 임시 스토어에서 쓸 gid.
const (
	linkGID1 = "ws1:test:node1"
	linkGID2 = "ws1:test:node2"
	linkGID3 = "ws1:test:node3"
)

// seedLinkNodes는 테스트 스토어에 노드 3개를 심는다 (지시 36 A2 노드 존재 검증 전제).
func seedLinkNodes(t *testing.T, dir string) {
	t.Helper()
	ctx := context.Background()
	storePath := filepath.Join(dir, "test.rl")
	setup := exec.CommandContext(ctx, "relate", "query",
		"--database", storePath,
		"CREATE (a:Node {gid: '"+linkGID1+"', name: '노드1', type: 'Decision'}), "+
			"(b:Node {gid: '"+linkGID2+"', name: '노드2', type: 'Concept'}), "+
			"(c:Node {gid: '"+linkGID3+"', name: '노드3', type: 'Note'})")
	if out, err := setup.CombinedOutput(); err != nil {
		t.Fatalf("노드 심기 실패: %v — %s", err, out)
	}
}

// 실패 주입용 간선 쓰기 스텁 — 지시 36 A2 그래프 실패 시나리오용.
type failingEdgeWriter struct{ err error }

func (f *failingEdgeWriter) UpsertManualEdges(_ context.Context, _ string, _ []graphstore.ManualEdgeInput) error {
	return f.err
}

// 기록용 간선 쓰기 스텁 — 지시 36 A2 간선 쓰기가 호출됐는지 확인용.
type recordingEdgeWriter struct {
	calls []graphstore.ManualEdgeInput
}

func (r *recordingEdgeWriter) UpsertManualEdges(_ context.Context, _ string, edges []graphstore.ManualEdgeInput) error {
	r.calls = append(r.calls, edges...)
	return nil
}

// TestCreateLinkAppearsInGraph는 링크 생성 후 links/backlinks에 나오는지 검증한다 (지시 36 A2).
// 재현 결과(수정 전): 링크 기록 파일에만 쓰고 그래프에는 간선이 없어 조회되지 않았다.
func TestCreateLinkAppearsInGraph(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, storeDir := newLinkTestHandler(t)
	seedLinkNodes(t, storeDir)

	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(linkGID1, `{"targetGid":"`+linkGID2+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusCreated {
		t.Fatalf("링크 생성 상태 = %d, 기대 201", rec.Code)
	}

	// 나가는 링크 조회에 대상이 떠야 한다.
	recL := httptest.NewRecorder()
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", linkGID1)
	reqL := httptest.NewRequest(http.MethodGet, "/nodes/"+linkGID1+"/links", nil)
	h.GetLinks(recL, reqL.WithContext(context.WithValue(reqL.Context(), chi.RouteCtxKey, rctx)))
	if recL.Code != http.StatusOK {
		t.Fatalf("링크 조회 상태 = %d, 기대 200", recL.Code)
	}
	var body struct {
		Items []struct {
			GID string `json:"gid"`
		} `json:"items"`
		Count int `json:"count"`
	}
	if err := json.Unmarshal(recL.Body.Bytes(), &body); err != nil {
		t.Fatalf("링크 조회 응답 파싱 실패: %v", err)
	}
	if body.Count != 1 || body.Items[0].GID != linkGID2 {
		t.Errorf("링크 조회 결과 = %+v, 기대 대상 %s 1건", body.Items, linkGID2)
	}

	// 백링크 조회에 소스가 떠야 한다.
	recB := httptest.NewRecorder()
	rctxB := chi.NewRouteContext()
	rctxB.URLParams.Add("gid", linkGID2)
	reqB := httptest.NewRequest(http.MethodGet, "/nodes/"+linkGID2+"/backlinks", nil)
	h.GetBacklinks(recB, reqB.WithContext(context.WithValue(reqB.Context(), chi.RouteCtxKey, rctxB)))
	if recB.Code != http.StatusOK {
		t.Fatalf("백링크 조회 상태 = %d, 기대 200", recB.Code)
	}
	var backBody struct {
		Items []struct {
			GID string `json:"gid"`
		} `json:"items"`
		Count int `json:"count"`
	}
	if err := json.Unmarshal(recB.Body.Bytes(), &backBody); err != nil {
		t.Fatalf("백링크 조회 응답 파싱 실패: %v", err)
	}
	if backBody.Count != 1 || backBody.Items[0].GID != linkGID1 {
		t.Errorf("백링크 조회 결과 = %+v, 기대 소스 %s 1건", backBody.Items, linkGID1)
	}
}

// TestCreateLinkDuplicateEdgeOnce는 같은 링크 재생성 409 + 간선 1개인지 검증한다 (지시 36 A2).
func TestCreateLinkDuplicateEdgeOnce(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	h, storeDir := newLinkTestHandler(t)
	seedLinkNodes(t, storeDir)

	body := `{"targetGid":"` + linkGID2 + `","linkType":"REFERENCES"}`

	rec1 := httptest.NewRecorder()
	h.CreateLink(rec1, createLinkRequest(linkGID1, body))
	if rec1.Code != http.StatusCreated {
		t.Fatalf("첫 링크 상태 = %d, 기대 201", rec1.Code)
	}

	// 같은 링크 재생성 — 409.
	rec2 := httptest.NewRecorder()
	h.CreateLink(rec2, createLinkRequest(linkGID1, body))
	if rec2.Code != http.StatusConflict {
		t.Errorf("중복 링크 상태 = %d, 기대 409", rec2.Code)
	}

	// 간선은 1개여야 한다 (멱등 — 그래프에 중복 간선이 생기면 안 됨).
	m := graphstore.NewStoreManager(storeDir, 5*time.Second)
	edges, err := m.ListEdges(context.Background(), "test")
	if err != nil {
		t.Fatalf("간선 조회 실패: %v", err)
	}
	if len(edges) != 1 {
		t.Errorf("간선 수 = %d, 기대 1 (멱등 위반)", len(edges))
	}
}

// TestCreateLinkMissingTargetRejected는 없는 대상 gid → 404/422 + 파일 줄 없는지 검증한다 (지시 36 A2).
func TestCreateLinkMissingTargetRejected(t *testing.T) {
	requireRelate(t)
	tmpLinks := isolatedLinks(t)
	h, storeDir := newLinkTestHandler(t)
	seedLinkNodes(t, storeDir)

	// 없는 대상 gid — 노드 심지 않음.
	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(linkGID1, `{"targetGid":"ws1:test:missing","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusNotFound && rec.Code != http.StatusUnprocessableEntity {
		t.Errorf("없는 대상 링크 상태 = %d, 기대 404 또는 422", rec.Code)
	}

	// 파일에 아무 줄도 없어야 한다.
	data, err := os.ReadFile(filepath.Join(tmpLinks, "test.md"))
	if err == nil && len(bytes.TrimSpace(data)) > 0 {
		t.Errorf("거부된 링크가 파일에 기록됨: %q", data)
	}
}

// TestCreateLinkGraphFailureKeepsFile은 그래프 실패 주입 → 502 + 파일에 기록을 검증한다 (지시 36 A2).
func TestCreateLinkGraphFailureKeepsFile(t *testing.T) {
	requireRelate(t)
	tmpLinks := isolatedLinks(t)
	storeDir := t.TempDir()
	stores := graphstore.NewStoreManager(storeDir, 5*time.Second)
	svc := &dummyBucketService{buckets: []BucketInfo{{ID: "test", Name: "링크 테스트 버킷"}}}
	h := New(stores, logging.New(), svc, nil)
	seedLinkNodes(t, storeDir)

	// 간선 쓰기 실패 주입 — 파일 기록은 유지되고 502가 나야 한다.
	h.SetEdgeWriter(&failingEdgeWriter{err: errors.New("그래프 반영 실패 주입")})

	rec := httptest.NewRecorder()
	h.CreateLink(rec, createLinkRequest(linkGID1, `{"targetGid":"`+linkGID2+`","linkType":"REFERENCES"}`))
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("그래프 실패 시 상태 = %d, 기대 502", rec.Code)
	}
	// detail에 지정 문구가 있어야 한다.
	var pb struct {
		Detail string `json:"detail"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &pb); err != nil {
		t.Fatalf("오류 응답 파싱 실패: %v", err)
	}
	if pb.Detail != "기록은 저장됨, 그래프 반영 실패 — 스토어 재구축으로 반영됨" {
		t.Errorf("detail = %q, 기대 지정 문구", pb.Detail)
	}

	// 파일에는 기록이 남아 있어야 한다.
	data, err := os.ReadFile(filepath.Join(tmpLinks, "test.md"))
	if err != nil {
		t.Fatalf("링크 파일 읽기 실패: %v", err)
	}
	if !bytes.Contains(data, []byte(linkGID1)) {
		t.Errorf("그래프 실패 시 파일 기록 없음: %q", data)
	}
}

// TestCreateLinkWritesEdgeProps는 간선 쓰기가 속성(유형·시각)과 함께 호출되는지 검증한다 (지시 36 A2).
func TestCreateLinkWritesEdgeProps(t *testing.T) {
	requireRelate(t)
	isolatedLinks(t)
	storeDir := t.TempDir()
	stores := graphstore.NewStoreManager(storeDir, 5*time.Second)
	svc := &dummyBucketService{buckets: []BucketInfo{{ID: "test", Name: "링크 테스트 버킷"}}}
	h := New(stores, logging.New(), svc, nil)
	seedLinkNodes(t, storeDir)

	rec := &recordingEdgeWriter{}
	h.SetEdgeWriter(rec)

	rec2 := httptest.NewRecorder()
	h.CreateLink(rec2, createLinkRequest(linkGID1, `{"targetGid":"`+linkGID2+`","linkType":"REFERENCES","note":"근거"}`))
	if rec2.Code != http.StatusCreated {
		t.Fatalf("링크 생성 상태 = %d, 기대 201", rec2.Code)
	}
	if len(rec.calls) != 1 {
		t.Fatalf("간선 쓰기 호출 수 = %d, 기대 1", len(rec.calls))
	}
	e := rec.calls[0]
	if e.SrcGID != linkGID1 || e.DstGID != linkGID2 {
		t.Errorf("간선 양 끝 = %s→%s", e.SrcGID, e.DstGID)
	}
	if e.EdgeType != "REFERENCES" {
		t.Errorf("간선 유형 = %q, 기대 REFERENCES", e.EdgeType)
	}
	if e.CreatedAt == "" {
		t.Error("간선 생성 시각 비어 있음")
	}
}

// TestCreateLinkBrokenLineSkipped는 깨진 줄을 건너뛰고 건수 세는지 검증한다 (지시 36 A1).
// 링크 접두사("- 링크: ")가 있는 줄만 링크 줄로 본다 — 접두사 없는 줄은 링크 줄이 아니다.
func TestCreateLinkBrokenLineSkipped(t *testing.T) {
	// 파서 단위 테스트 — 파일 기록과 무관하게 파싱 결과만 확인한다.
	content := "- 링크: ws1:test:node1 → ws1:test:node2 (REFERENCES) [2026-12-28T00:00:00Z]\n" +
		"깬 줄입니다\n" + // 링크 접두사 없음 — 링크 줄 아님 (건너뛰기 대상 아님)
		"- 링크: ws1:test:node2 → ws1:test:node3\n" +
		"- 링크: 깨진줄 화살표없음\n"
	res := parseLinkLog(content)
	if len(res.Links) != 2 {
		t.Errorf("파싱된 링크 수 = %d, 기대 2 (깨진 줄 1개 건너뜀)", len(res.Links))
	}
	if res.Skipped != 1 {
		t.Errorf("건너뛴 줄 수 = %d, 기대 1 (화살표 없는 링크 줄)", res.Skipped)
	}
	if res.Links[0].SourceGID != linkGID1 || res.Links[0].TargetGID != linkGID2 {
		t.Errorf("첫 링크 = %+v", res.Links[0])
	}
	if res.Links[0].LinkType != "REFERENCES" {
		t.Errorf("첫 링크 유형 = %q, 기대 REFERENCES", res.Links[0].LinkType)
	}
	if res.Links[0].CreatedAt != "2026-12-28T00:00:00Z" {
		t.Errorf("첫 링크 시각 = %q, 기대 2026-12-28T00:00:00Z", res.Links[0].CreatedAt)
	}
	// 두 번째 줄은 유형 생략 — LINKS_TO 기본.
	if res.Links[1].LinkType != "LINKS_TO" {
		t.Errorf("두 번째 링크 유형 = %q, 기대 LINKS_TO (생략 기본)", res.Links[1].LinkType)
	}
}

// TestLinkLineExistsV2Compat는 파서가 구버전·신버전 줄을 모두 읽는지 확인한다 (지시 36 A1).
func TestLinkLineExistsV2Compat(t *testing.T) {
	// 구버전 줄 (시각 없음).
	oldLine := "- 링크: ws1:test:node1 → ws1:test:node2 (REFERENCES)"
	if !linkLineExistsV2(oldLine, linkGID1, linkGID2, "REFERENCES") {
		t.Error("구버전 줄 중복 판정 실패")
	}
	// 신버전 줄 (시각 있음).
	newLine := "- 링크: ws1:test:node1 → ws1:test:node2 (REFERENCES) [2026-12-28T00:00:00Z]"
	if !linkLineExistsV2(newLine, linkGID1, linkGID2, "REFERENCES") {
		t.Error("신버전 줄 중복 판정 실패")
	}
	// 다른 유형은 중복 아님.
	if linkLineExistsV2(newLine, linkGID1, linkGID2, "DECIDES") {
		t.Error("다른 유형이 중복으로 판정됨")
	}
}
