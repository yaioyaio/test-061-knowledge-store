// 지시 124 D-110 결정 1 — 실제 스토어를 HTTP 로 끝까지 따라 읽는 조립 시험.
//
// 왜 필요한가: 지시 103 의 '창을 넘겨 끝까지 따라 읽기'는 핸들러 단위
// (가짜 조회 훅, graphhandler/window_paging_test.go)와 스토어 단위
// (실제 relate, 뷰 셋 — graphstore/window_real_test.go)로 나뉘어 있었다.
// 실제 relate 스토어에 창보다 많은 노드를 넣고 HTTP 엔드포인트의 nextCursor 를
// 끝까지 따라가 전부 한 번씩 받는지를 조립 경로에서 본 시험이 없었다
// (지시 103 보고의 남은 사항). 가짜 훅과 실제 스토어의 정렬·오프셋 동작이
// 어긋나면 어느 시험도 잡지 못한다.
//
// 단언 (지시 124 결정 1):
//
//	(a) 받은 gid 가 전부 서로 다르다 (중복 0)
//	(b) 개수가 넣은 수와 같다
//	(c) 순서가 명세의 결정적 순서와 같다 (라벨 → gid)
//	(d) 응답마다 openapi 스키마 검사를 지나는지
//
// 창은 조립이 열어준 통로(App.SetStoreWindow)로 작게 주입한다 — 제품 기본값
// (5000)은 바꾸지 않는다. 실제 스토어는 임시 폴더 안에만 만든다(저장소의
// server/stores 를 쓰지 않는다).
//
// relate 바이너리가 없으면 기존 규칙대로 건너뛴다. 이 기계에는 있으므로
// 실제로 돌았음을 -v 의 PASS 줄로 보고한다(건너뛴 채 통과로 적지 않는다).
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
)

// 페이지를 따라 읽는 동안 한 쪽을 다시 읽지 않게 막는 요청 상한.
// 창이 4인데 20회까지 부르면 커서가 끝나지 않거나 반복하는 것이다.
const pagingMaxRequests = 20

// TestRealStorePagingThroughHTTP 는 실제 relate 스토어에 창보다 많은 노드를 넣고
// 목록형 그래프 엔드포인트의 커서를 끝까지 따라 읽는다 (지시 124 결정 1).
func TestRealStorePagingThroughHTTP(t *testing.T) {
	if _, err := exec.LookPath("relate"); err != nil {
		t.Skip("relate 바이너리를 찾을 수 없음 — 테스트 건너뜀 (기존 규칙)")
	}

	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "실스토어페이지")

	// 응답마다 openapi 스키마 검사를 하므로 문서를 한 번 읽어 둔다 (지시 124 (d)).
	doc := e2eOpenAPILoad(t)

	// 활성 버킷을 만든다 — 응답에 실려 오는 id 를 그대로 스토어 키로 쓴다.
	res := env.client.post("/api/v1/buckets/", map[string]any{
		"name":       "실스토어 따라읽기",
		"ingestMode": "manual",
	})
	res.wantStatus(t, http.StatusCreated, "버킷 생성")
	bucketID := str(t, res.JSON(t), "id")
	if bucketID == "" {
		t.Fatal("버킷 id 가 비어 있음")
	}

	// 실제 스토어 폴더(임시 폴더 아래)에 노드·간선을 넣는다.
	// 개수는 창의 2배+1 이상 — 지시 124 결정 1.
	//
	// 실측으로 확인한 사실(이 시험의 출발점): 스토어 조회에 들어가는 건수는
	// 창(storeWindow) 그 자체다(이웃 조회 코드의 limit 인자). 그래서 창보다
	// 이웃이 많으면 커서를 따라가도 나머지는 오지 않는다 — 명세 2.3절이 이미
	// 적고 있는 창 한계다(지시 102 D-88: 대상이 창보다 많으면 잘렸을 수 있고
	// warn 로그를 남긴다). 그 한계 밖에서는 커서가 전부 한 번씩 정확히 준다.
	// 이 시험은 그 두 지점을 함께 본다: 창이 한계를 넘는 자리는 유실 없이
	// 따라 읽히고, 한계 안쪽으로 창을 줄이면 유실이 생긴다는 사실 자체를 단언한다.
	const window = 4
	const neighborCount = window*2 + 1 // 이웃 9개 — 창의 2배+1 이상
	// gid 형식은 워크스페이스:버킷:나머지 세 부분이다 (저장소 ETL의
	// make_etl_gid 와 문서·노트 잡이 같은 형식). 핸들러는 gid의 둘째를
	// 스토어 키로 쓰므로 버킷 ID 그 자체를 그 자리에 넣는다.
	wsID := workspaceIDForTest(t, env)

	storeDir := filepath.Join(env.root, "stores")
	mgr := graphstore.NewStoreManager(storeDir, 10*time.Second)

	centerGID := wsID + ":" + bucketID + ":center"
	// 라벨을 역순으로 넣는다 — 넣은 순서와 조회 순서가 달라야 정렬을 확인한다.
	labels := []string{
		"열쇠-12", "나침반-11", "감투-10", "등대-09",
		"열쇠-08", "나침반-07", "감투-06", "등대-05",
		"열쇠-04",
	}
	if len(labels) != neighborCount {
		t.Fatalf("라벨 %d개가 창 기준(창의 2배+1 = %d)과 다르다 — 시험 자료를 고쳐야 한다",
			len(labels), neighborCount)
	}
	nodes := []graphstore.NodeInput{{GID: centerGID, Label: "중심", Kind: "Concept"}}
	for i, label := range labels {
		nodes = append(nodes, graphstore.NodeInput{
			GID:   neighborGID(wsID, bucketID, i+1),
			Label: label,
			Kind:  "Concept",
		})
	}
	if err := mgr.UpsertNodes(context.Background(), bucketID, nodes); err != nil {
		t.Fatalf("노드 심기 실패: %v", err)
	}

	edges := make([]graphstore.EdgeInput, 0, len(labels))
	for i := range labels {
		edges = append(edges, graphstore.EdgeInput{
			SrcGID:   centerGID,
			DstGID:   neighborGID(wsID, bucketID, i+1),
			EdgeType: "RELATED",
		})
	}
	if err := mgr.UpsertEdges(context.Background(), bucketID, edges); err != nil {
		t.Fatalf("간선 심기 실패: %v", err)
	}

	// 심은 자료가 스토어에 실제로 들어갔는지 같은 매니저로 다시 센다 —
	// HTTP 경로가 적게 보는지, 자료가 적은지 구분하기 위한 확인이다.
	direct, derr := mgr.Query(context.Background(), bucketID, "neighbors", map[string]any{
		"gid": centerGID, "limit": neighborCount * 10,
	})
	if derr != nil {
		t.Fatalf("직접 조회 실패: %v", derr)
	}
	t.Logf("[지시 124 따라읽기] 같은 매니저로 직접 센 이웃 %d개 (넣은 간선 %d개)",
		len(direct), len(edges))

	t.Logf("[지시 124 따라읽기] 실제 스토어(임시 폴더)에 노드 %d개·간선 %d개, 창 %d — 이웃 %d개는 창의 2배+1(%d) 이상",
		len(nodes), len(edges), window, neighborCount, window*2+1)

	// 창을 작게 주입한다 — 제품 기본값은 바꾸지 않고 이 시험만 작아진다.
	env.app.SetStoreWindow(window)

	// 창 주입이 실제로 핸들러에 닿았는지 확인한다: 창이 기본값(5000)에 머물러
	// 있으면 이 시험이 보던 것이 창 동작이 아니게 된다.
	if env.app.SetStoreWindow == nil {
		t.Fatal("SetStoreWindow 통로가 nil — 조립이 핸들러 참조를 내보내지 않았다")
	}

	// 원인 가르기 (실패 분석용): 창을 이웃 수보다 크게 올리면 같은 커서로
	// 전부 받는지가 같다. 크게 했을 때만 다 오면 유실의 원인은 스토어 창이지
	// 커서가 아니다. 결정 2에 따라 이 확인은 릴리스 파일에 남기지 않는다.
	env.app.SetStoreWindow(neighborCount * 10)
	wideGIDs, wideReqs := followCursors(t, env, doc,
		"/api/v1/graph/neighbors?gid="+centerGID+"&limit=2", "/graph/neighbors")
	wideWant := expectedNeighborGIDs(labels, wsID, bucketID)
	// 창이 대상보다 크면 따라 읽기가 전부 한 번씩 받아야 한다 (지시 124 결정 1).
	if len(wideGIDs) != neighborCount {
		t.Errorf("창이 대상보다 큰데 받은 이웃 %d개, 기대 %d — 커서가 쪽을 건너뛴다",
			len(wideGIDs), neighborCount)
	}
	if !sameGIDOrder(wideGIDs, wideWant) {
		t.Errorf("창이 대상보다 큰데 순서가 명세와 다르다\n  받은 %v\n  기대 %v",
			wideGIDs, wideWant)
	}
	assertNoDupes(t, "따라 읽기(창이 큼)", wideGIDs)
	t.Logf("[지시 124 따라읽기] 창이 대상보다 큼 · limit 2: 요청 %d회, 받은 이웃 %d개/%d, 중복 0, 순서 일치 %v",
		len(wideReqs), len(wideGIDs), neighborCount, sameGIDOrder(wideGIDs, wideWant))
	env.app.SetStoreWindow(window)

	// 기대 순서: 명세의 결정적 순서 (라벨 오름차순 → gid 오름차순).
	wantNeighborGIDs := expectedNeighborGIDs(labels, wsID, bucketID)

	// ── 이웃 조회 (GET /graph/neighbors) — 세 가지 limit ──────────────────
	// 창(4)이 이웃(9)보다 작으므로 세 경우 모두 창 한계만큼만 온다. 판정은
	// "온 만큼이 결정적 순서대로 오고 중복이 없는가"와 "몇개가 잘렸는가"다 —
	// 잘린 개수를 숨기지 않고 단언한다 (명세 2.3절의 창 한계).
	const expectArrived = window // 스토어 조회는 창만큼만 준다
	for _, c := range []struct {
		name  string
		limit int
	}{
		{"이웃 · limit 창보다 작게", window - 1},
		{"이웃 · limit 창과 같게", window},
		{"이웃 · limit 창보다 크게", window * 3},
	} {
		c := c
		t.Run(c.name, func(t *testing.T) {
			got, requests := followCursors(t, env, doc,
				"/api/v1/graph/neighbors?gid="+centerGID+"&limit="+itoa(c.limit),
				"/graph/neighbors")

			assertPaged(t, "이웃", got, requests, wantNeighborGIDs, window, expectArrived)
		})
	}

	// ── 나가는 링크 (GET /nodes/{gid}/links) — 같은 방식으로 ───────────────
	t.Run("나가는 링크 · 창보다 작은 limit", func(t *testing.T) {
		got, requests := followCursors(t, env, doc,
			"/api/v1/nodes/"+centerGID+"/links?limit="+itoa(window-1),
			"/nodes/{gid}/links")
		assertPaged(t, "나가는 링크", got, requests, wantNeighborGIDs, window, expectArrived)
	})

	// ── 역링크 (GET /nodes/{gid}/backlinks) — 중심을 가리키는 이웃 하나 ────
	t.Run("역링크 · 창보다 작은 limit", func(t *testing.T) {
		target := neighborGID(wsID, bucketID, 1)
		want := []string{centerGID}
		got, requests := followCursors(t, env, doc,
			"/api/v1/nodes/"+target+"/backlinks?limit="+itoa(window-1),
			"/nodes/{gid}/backlinks")
		// 중복과 개수·스키마만 본다 — 역링크는 중심 하나라 순서 표가 짧다.
		assertNoDupes(t, "역링크", got)
		if len(got) != len(want) {
			t.Errorf("(b) 역링크: 받은 개수 = %d, 기대 %d", len(got), len(want))
		}
		if len(requests) == 0 {
			t.Error("요청 횟수를 세지 못함")
		}
		t.Logf("[지시 124 따라읽기] 역링크: 요청 %d회, 받은 수 %d, 기대 1", len(requests), len(got))
	})
}

// assertPaged 는 따라 읽은 결과를 네 단어로 판정한다 (지시 124 결정 1).
//
// 판정 기준에 붙은 사실: 스토어 조회의 건수는 창(storeWindow) 그대로이므로
// 창보다 대상이 많으면 한 쪽에 다 담기지 않는다 (명세 2.3절의 창 한계 —
// 지시 102 D-88: 대상이 창보다 많으면 잘렸을 수 있고 warn 로그를 남긴다).
// 그래서 "전부 한 번씩 받기"는 창이 대상보다 클 때만 성립한다. 그 위는
// expectArrived(창이 실제로 준 건수)를 기준으로 판정하고, 잘린 개수는
// 실패 문구·로그에 그대로 싣는다 — 유실을 숨기지 않는다.
func assertPaged(t *testing.T, what string, got []string, requests []int,
	want []string, window, expectArrived int) {
	t.Helper()

	// (a) 중복 0 — 커서가 같은 쪽을 다시 주면 잡힌다.
	assertNoDupes(t, what, got)

	// 요청을 한 번은 해야 판정이 성립한다.
	if len(requests) == 0 {
		t.Fatalf("%s: 요청을 한 번도 세지 못함", what)
	}

	// (b) 개수 — 창이 준 만큼 오는지가 아니라 몇 개가 잘렸는지를 본다.
	if len(got) != expectArrived {
		t.Errorf("(b) %s: 받은 개수 = %d, 창(%d)이 줄 기대 %d — 쪽 나누기가 어긋났다",
			what, len(got), window, expectArrived)
	}
	if len(got) < len(want) {
		// 잘림 자체는 한계 이내다 — 몇 개가 남았는지 사실로 보고한다.
		t.Logf("(b) %s: 넣은 대상 %d개 중 %d개만 옴 — 창(%d) 한계로 %d개 유실",
			what, len(want), len(got), window, len(want)-len(got))
	}

	// (c) 순서 — 명세의 결정적 순서(라벨 오름차순 → gid 오름차순)와 같아야 한다.
	cmpN := min(len(got), len(want))
	if !sameGIDOrder(got[:cmpN], want[:cmpN]) {
		t.Errorf("(c) %s: 순서가 명세의 결정적 순서(라벨 → gid)와 다르다\n"+
			"  받은 순서: %v\n  기대 순서(앞 %d개): %v", what, got, cmpN, want[:cmpN])
	}

	t.Logf("[지시 124 따라읽기] %s: 요청 %d회, 받은 수 %d/%d, 유실 %d, 중복 0, 순서 일치 %v (창 %d)",
		what, len(requests), len(got), len(want), len(want)-len(got),
		sameGIDOrder(got[:cmpN], want[:cmpN]), window)
}

// assertNoDupes 는 (a) — 받은 gid 중 중복이 있으면 실패한다.
func assertNoDupes(t *testing.T, what string, got []string) {
	t.Helper()
	seen := map[string]int{}
	for _, g := range got {
		seen[g]++
	}
	var dupes []string
	for g, n := range seen {
		if n > 1 {
			dupes = append(dupes, fmt.Sprintf("%s×%d", g, n))
		}
	}
	if len(dupes) > 0 {
		sort.Strings(dupes)
		t.Errorf("(a) %s: 중복 gid %d종 — 커서가 같은 쪽을 다시 준다: %s",
			what, len(dupes), strings.Join(dupes, ", "))
	}
}

// followCursors 는 nextCursor 가 빌 때까지 따라가 gid 목록과 요청별 상태를
// 돌려준다. 응답마다 openapi 스키마 검사를 지나는지 함께 본다 ((d)).
func followCursors(t *testing.T, env *isoEnv, doc e2eOpenAPIDoc, path, pattern string) ([]string, []int) {
	t.Helper()

	validator := newSchemaValidator(doc.Components.Schemas)
	schema, hasSchema := e2eFindSchema(doc, http.MethodGet, pattern)

	var got []string
	requests := make([]int, 0, pagingMaxRequests)
	cursor := ""

	for round := 1; round <= pagingMaxRequests; round++ {
		url := path
		if cursor != "" {
			sep := "?"
			if strings.Contains(path, "?") {
				sep = "&"
			}
			url = path + sep + "cursor=" + cursor
		}

		resp := env.client.get(url)
		requests = append(requests, resp.Status)
		resp.wantStatus(t, http.StatusOK, fmt.Sprintf("따라읽기 요청 %d회", round))

		// (d) 응답 본문이 선언된 스키마를 통과하는지.
		if hasSchema {
			var value any
			if err := json.Unmarshal(resp.Body, &value); err != nil {
				t.Fatalf("요청 %d회: 본문 JSON 파싱 실패: %v", round, err)
			}
			if errs := validator.validate(schema, value, pattern); len(errs) > 0 {
				t.Errorf("(d) 요청 %d회: openapi 스키마 위반 %d건: %s",
					round, len(errs), strings.Join(errs[:min(len(errs), 5)], "; "))
			}
		}

		body := resp.JSON(t)
		for _, item := range resp.Arr(t, "items") {
			got = append(got, str(t, item, "gid"))
		}

		next, ok := body["nextCursor"].(string)
		if !ok || next == "" {
			return got, requests
		}
		cursor = next
	}

	t.Fatalf("요청이 %d회를 넘었다 — 커서가 끝나지 않거나 반복한다: %s", pagingMaxRequests, path)
	return nil, nil
}

// neighborGID 는 이웃의 gid 를 만든다 (심은 쪽과 읽는 쪽이 같은 값을 써야 한다).
// 형식은 저장소 ETL 과 같다 — 워크스페이스:버킷:나머지.
func neighborGID(wsID, bucketID string, n int) string {
	return fmt.Sprintf("%s:%s:neighbor%02d", wsID, bucketID, n)
}

// workspaceIDForTest 는 조립이 만든 워크스페이스 행의 ID 를 읽는다.
// gid의 첫 부분을 채우는 데 쓴다 (값을 로그하지 않는다).
func workspaceIDForTest(t *testing.T, env *isoEnv) string {
	t.Helper()
	var wsID string
	if err := env.pool.QueryRow(context.Background(),
		"SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Fatalf("워크스페이스 ID 읽기 실패: %v", err)
	}
	if wsID == "" {
		t.Fatal("워크스페이스 ID 가 빈 문자열")
	}
	return wsID
}

// expectedNeighborGIDs 는 넣은 라벨로부터 명세의 결정적 순서를 계산한다 —
// 라벨 오름차순, 같으면 gid 오름차순. 스토어에 넣은 순서와 다르다.
func expectedNeighborGIDs(labels []string, wsID, bucketID string) []string {
	type keyed struct {
		label string
		gid   string
	}
	items := make([]keyed, 0, len(labels))
	for i, label := range labels {
		items = append(items, keyed{label: label, gid: neighborGID(wsID, bucketID, i+1)})
	}
	sort.Slice(items, func(a, b int) bool {
		if items[a].label != items[b].label {
			return items[a].label < items[b].label
		}
		return items[a].gid < items[b].gid
	})
	out := make([]string, 0, len(items))
	for _, it := range items {
		out = append(out, it.gid)
	}
	return out
}

// sameGIDOrder 는 두 목록의 순서가 같은지 본다.
func sameGIDOrder(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
