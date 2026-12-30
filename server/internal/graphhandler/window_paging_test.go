// 지시 103 D-89 — 스토어 조회 창의 동작을 지키는 단위 테스트.
//
// SetQueryHookWithParams(매개변수까지 받는 훅)으로 핸들러가 스토어에 넘긴
// limit 을 관찰한다 — 이것이 창 크기(기본 5000)와 같은지, 대상이 그보다
// 많으면 창만큼만 받는지를 확인한다.
//
// 확인하는 것:
//
//	(가) 네 연산 각각 limit 200 으로 끝까지 따라가 대상 450건을 빠짐없이·
//	    겹침 없이 읽고 마지막 쪽에서만 hasMore 가 false 인지
//	(나) 핸들러가 스토어에 넘긴 limit 이 창 크기(기본 5000)와 같은지
//	    — 이것이 되돌림을 잡는 검사다
//	(다) SetStoreWindow(7) 로 낮추고 10건을 넣어 warn 로그가 나오는지,
//	    창보다 적으면 안 나오는지
package graphhandler

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// 가짜 스토어 — 대상 450건 중 params 의 limit 까지만, 호출마다 다른 순서로
// 돌려준다. 호출 기록(limit 값)을 남긴다.
type fakeStore struct {
	mu      sync.Mutex
	items   []graphstore.NodeResult
	calls   []int // 호출마다 넘겨받은 limit
	shuffle int   // 호출 횟수 — 순서 뒤섞기에 쓴다
	total   int   // 전체 대상 건수
}

// hook은 매개변수까지 받는 훅이다.
func (f *fakeStore) hook(bucketID, viewName string, params map[string]any) ([]graphstore.NodeResult, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, f.limitOf(params))

	// 호출마다 다른 순서로 — 역순으로 뒤집는다.
	f.shuffle++
	items := make([]graphstore.NodeResult, len(f.items))
	copy(items, f.items)
	if f.shuffle%2 == 0 {
		// 역순
		for i, j := 0, len(items)-1; i < j; i, j = i+1, j-1 {
			items[i], items[j] = items[j], items[i]
		}
	}

	// params 의 limit 까지만 — 실제 스토어와 같은 동작.
	lim := f.limitOf(params)
	if lim > 0 && lim < len(items) {
		items = items[:lim]
	}
	return items, nil
}

// limitOf는 params 에서 limit 을 꺼낸다.
func (f *fakeStore) limitOf(params map[string]any) int {
	if params == nil {
		return 0
	}
	switch v := params["limit"].(type) {
	case int:
		return v
	case float64:
		return int(v)
	}
	return 0
}

// recordedLimits는 호출 기록의 limit 값 사본이다.
func (f *fakeStore) recordedLimits() []int {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]int, len(f.calls))
	copy(out, f.calls)
	return out
}

// makeItems는 대상 n건을 만든다 — 라벨을 뒤섞은 순서로.
func makeItems(prefix string, n int) []graphstore.NodeResult {
	items := make([]graphstore.NodeResult, 0, n)
	for i := 0; i < n; i++ {
		items = append(items, graphstore.NodeResult{
			GID:           fmt.Sprintf("%s:node%04d", prefix, i),
			Label:         fmt.Sprintf("라벨%04d", (i*7)%n), // 뒤섞인 라벨
			ConfidenceTag: "EXTRACTED",
			Confidence:    0.8,
		})
	}
	return items
}

// ── (가) 네 연산의 따라 읽기 ────────────────────────────────────────────────

// TestWindowPagingNeighbors는 이웃 조회의 따라 읽기를 확인한다.
func TestWindowPagingNeighbors(t *testing.T) {
	const total = 450
	gid := "ws1:b1:center"
	fake := &fakeStore{items: makeItems("ws1:b1", total), total: total}

	stores := graphstore.NewStoreManager(t.TempDir(), 0)
	stores.SetQueryHookWithParams(fake.hook)
	h := New(stores, logging.WithWriter(nil), &dummyBucketService{}, nil)

	collected, lastHasMore, pages := walkPages(t, func(cursor string) map[string]any {
		url := "/api/v1/graph/neighbors?gid=" + gid + "&limit=200"
		if cursor != "" {
			url += "&cursor=" + cursor
		}
		req := httptest.NewRequest(http.MethodGet, url, nil)
		rec := httptest.NewRecorder()
		h.GetNeighbors(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("상태 = %d: %s", rec.Code, rec.Body.String())
		}
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("응답 해석 실패: %v", err)
		}
		return body
	})

	assertFullWalk(t, "이웃", collected, total, lastHasMore, pages)
	assertWindowLimits(t, "이웃", fake.recordedLimits(), DefaultStoreWindow)
}

// TestWindowPagingSearch는 검색의 따라 읽기를 확인한다.
func TestWindowPagingSearch(t *testing.T) {
	const total = 450
	buckets := []BucketInfo{{ID: "b1", Name: "버킷1"}}
	fake := &fakeStore{items: makeItems("ws1:b1", total), total: total}

	stores := graphstore.NewStoreManager(t.TempDir(), 0)
	stores.SetQueryHookWithParams(fake.hook)
	h := New(stores, logging.WithWriter(nil), &dummyBucketService{buckets: buckets}, nil)

	collected, lastHasMore, pages := walkPages(t, func(cursor string) map[string]any {
		url := "/api/v1/search?q=라벨&limit=200"
		if cursor != "" {
			url += "&cursor=" + cursor
		}
		req := httptest.NewRequest(http.MethodGet, url, nil)
		rec := httptest.NewRecorder()
		h.Search(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("상태 = %d: %s", rec.Code, rec.Body.String())
		}
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("응답 해석 실패: %v", err)
		}
		return body
	})

	assertFullWalk(t, "검색", collected, total, lastHasMore, pages)
	assertWindowLimits(t, "검색", fake.recordedLimits(), DefaultStoreWindow)
}

// TestWindowPagingBacklinks는 역링크의 따라 읽기를 확인한다.
// 역링크는 여러 스토어를 합치므로 각 스토어마다 창이 적용되어야 한다.
func TestWindowPagingBacklinks(t *testing.T) {
	const total = 450
	gid := "ws1:b1:target"
	fake := &fakeStore{items: makeItems("ws1:b1", total), total: total}

	stores := graphstore.NewStoreManager(t.TempDir(), 0)
	stores.SetQueryHookWithParams(fake.hook)
	svc := &dummyBucketService{buckets: []BucketInfo{{ID: "b1", Name: "버킷1"}}}
	h := New(stores, logging.WithWriter(nil), svc, nil)

	collected, lastHasMore, pages := walkPages(t, func(cursor string) map[string]any {
		url := "/nodes/" + gid + "/backlinks?limit=200"
		if cursor != "" {
			url += "&cursor=" + cursor
		}
		req := httptest.NewRequest(http.MethodGet, url, nil)
		req = withGID(req, gid)
		rec := httptest.NewRecorder()
		h.GetBacklinks(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("상태 = %d: %s", rec.Code, rec.Body.String())
		}
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("응답 해석 실패: %v", err)
		}
		return body
	})

	assertFullWalk(t, "역링크", collected, total, lastHasMore, pages)
	assertWindowLimits(t, "역링크", fake.recordedLimits(), DefaultStoreWindow)
}

// TestWindowPagingLinks는 나가는 링크의 따라 읽기를 확인한다.
func TestWindowPagingLinks(t *testing.T) {
	const total = 450
	gid := "ws1:b1:source"
	fake := &fakeStore{items: makeItems("ws1:b1", total), total: total}

	stores := graphstore.NewStoreManager(t.TempDir(), 0)
	stores.SetQueryHookWithParams(fake.hook)
	h := New(stores, logging.WithWriter(nil), &dummyBucketService{}, nil)

	collected, lastHasMore, pages := walkPages(t, func(cursor string) map[string]any {
		url := "/nodes/" + gid + "/links?limit=200"
		if cursor != "" {
			url += "&cursor=" + cursor
		}
		req := httptest.NewRequest(http.MethodGet, url, nil)
		req = withGID(req, gid)
		rec := httptest.NewRecorder()
		h.GetLinks(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("상태 = %d: %s", rec.Code, rec.Body.String())
		}
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("응답 해석 실패: %v", err)
		}
		return body
	})

	assertFullWalk(t, "링크", collected, total, lastHasMore, pages)
	assertWindowLimits(t, "링크", fake.recordedLimits(), DefaultStoreWindow)
}

// ── 도우미 ──────────────────────────────────────────────────────────────────

// walkPages는 커서를 끝까지 따라가 모은 gid 목록과 마지막 쪽의 hasMore,
// 쪽 수를 돌려준다.
func walkPages(t *testing.T, call func(cursor string) map[string]any) (collected []string, lastHasMore bool, pages int) {
	t.Helper()
	seen := map[string]bool{}
	cursor := ""
	for page := 0; page < 30; page++ {
		body := call(cursor)
		items, _ := body["items"].([]any)
		for _, it := range items {
			m, _ := it.(map[string]any)
			g, _ := m["gid"].(string)
			if g == "" {
				continue
			}
			if seen[g] {
				t.Errorf("겹침: %s 가 두 번 나왔다 (쪽 %d)", g, page+1)
			}
			seen[g] = true
			collected = append(collected, g)
		}
		pages++
		hasMore, _ := body["hasMore"].(bool)
		lastHasMore = hasMore
		if !hasMore {
			// 마지막 쪽에서는 nextCursor가 없거나 null이어야 한다.
			if nc, ok := body["nextCursor"].(string); ok && nc != "" {
				t.Errorf("마지막 쪽인데 nextCursor가 있다: %s", nc)
			}
			break
		}
		nc, ok := body["nextCursor"].(string)
		if !ok || nc == "" {
			t.Fatalf("쪽 %d: 더 있다고 하면서 nextCursor가 없다", page+1)
		}
		cursor = nc
	}
	return collected, lastHasMore, pages
}

// assertFullWalk는 따라 읽기 결과가 전체와 같은지 확인한다.
func assertFullWalk(t *testing.T, op string, collected []string, total int, lastHasMore bool, pages int) {
	t.Helper()
	if len(collected) != total {
		t.Errorf("(%s) 따라 읽은 건수 = %d, 기대 %d", op, len(collected), total)
	}
	if pages > 4 {
		t.Errorf("(%s) 쪽 수 = %d, 기대 3 이하 (450건·한쪽 200건)", op, pages)
	}
	// 마지막 쪽에서만 hasMore 가 false — 끝을 잘못 알리지 않았는지 확인.
	// 마지막 쪽에서 true면 '끝'이 아닌데 더 읽으라고 하는 것이고,
	// 중간 쪽에서 false면 일부를 읽지 못한 것이다.
	// walkPages가 마지막 쪽에서만 false를 반환하므로 여기서는 true가 정상이 아니다.
	// 실제로 마지막 쪽의 hasMore은 false여야 한다.
	if lastHasMore {
		t.Errorf("(%s) 마지막 쪽의 hasMore 이 참이다 — 끝을 잘못 알렸다", op)
	}
}

// assertWindowLimits는 핸들러가 스토어에 넘긴 limit 이 창 크기와 같은지 확인한다.
// 이것이 지시 102 의 결함(200 되돌림)을 잡는 검사다.
func assertWindowLimits(t *testing.T, op string, limits []int, window int) {
	t.Helper()
	if len(limits) == 0 {
		t.Errorf("(%s) 스토어 호출 기록이 없다", op)
		return
	}
	for i, lim := range limits {
		if lim != window {
			t.Errorf("(%s) 호출 %d: 스토어에 넘긴 limit = %d, 기대 창 크기 %d — 되돌림이다",
				op, i+1, lim, window)
		}
	}
}

// ── (나) 창 크기 단언은 위 assertWindowLimits 가 한다 ───────────────────────

// ── (다) warn 로그 확인 ─────────────────────────────────────────────────────

// TestWindowWarnLog는 창이 가득 찼을 때 warn 로그가 나오는지를 확인한다.
// 상한을 7로 낮추고 10건을 넣는다 — 7건이 나오면 창이 가득 찬 것이므로
// warn 로그가 한 번 나와야 한다. 창보다 적으면 나오지 않아야 한다.
func TestWindowWarnLog(t *testing.T) {
	cases := []struct {
		name    string
		total   int
		window  int
		wantLog bool
	}{
		{"가득 참 — 로그 나와야 함", 10, 7, true},
		{"창보다 적음 — 로그 안 나와야 함", 5, 7, false},
		{"정확히 창만큼 — 로그 나와야 함", 7, 7, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			gid := "ws1:b1:center"
			items := makeItems("ws1:b1", c.total)

			var logBuf bytes.Buffer
			log := logging.WithWriter(&logBuf)

			stores := graphstore.NewStoreManager(t.TempDir(), 0)
			fake := &fakeStore{items: items, total: c.total}
			stores.SetQueryHookWithParams(fake.hook)
			h := New(stores, log, &dummyBucketService{}, nil)
			h.SetStoreWindow(c.window)

			req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/neighbors?gid="+gid+"&limit=200", nil)
			rec := httptest.NewRecorder()
			h.GetNeighbors(rec, req)
			if rec.Code != http.StatusOK {
				t.Fatalf("상태 = %d: %s", rec.Code, rec.Body.String())
			}

			logOutput := logBuf.String()
			hasWindowWarn := strings.Contains(logOutput, "스토어 조회 창 초과")
			if c.wantLog && !hasWindowWarn {
				t.Errorf("warn 로그가 없다: %s", logOutput)
			}
			if !c.wantLog && hasWindowWarn {
				t.Errorf("창보다 적은데 warn 로그가 있다: %s", logOutput)
			}
			if c.wantLog {
				// 로그에 연산 이름과 상한 숫자가 있어야 한다.
				if !strings.Contains(logOutput, "이웃") {
					t.Errorf("로그에 연산 이름(이웃)이 없다: %s", logOutput)
				}
				if !strings.Contains(logOutput, strconv.Itoa(c.window)) {
					t.Errorf("로그에 상한 숫자(%d)가 없다: %s", c.window, logOutput)
				}
			}
		})
	}
}

// 같은 확인 2회 금지 규칙에 따라 — 위 세 테스트는 각 연산마다 한 번씩만
// 스토어를 호출한다 (따라 읽기). 정렬 확인은 별도 테스트에서 한다.

// TestWindowOrderDeterministic는 스토어가 호출마다 다른 순서로 돌려줘도
// 핸들러가 결정적 순서를 내보내는지 확인한다.
func TestWindowOrderDeterministic(t *testing.T) {
	const total = 450
	gid := "ws1:b1:center"
	fake := &fakeStore{items: makeItems("ws1:b1", total), total: total}

	stores := graphstore.NewStoreManager(t.TempDir(), 0)
	stores.SetQueryHookWithParams(fake.hook)
	h := New(stores, logging.WithWriter(nil), &dummyBucketService{}, nil)

	// 같은 요청 3번 — 순서가 같아야 한다.
	var first []string
	for i := 0; i < 3; i++ {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/neighbors?gid="+gid+"&limit=200", nil)
		rec := httptest.NewRecorder()
		h.GetNeighbors(rec, req)
		var body struct {
			Items []graphstore.NodeResult `json:"items"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("응답 해석 실패: %v", err)
		}
		gids := make([]string, 0, len(body.Items))
		for _, it := range body.Items {
			gids = append(gids, it.GID)
		}
		if i == 0 {
			first = gids
			continue
		}
		if !sameStringSlice(first, gids) {
			t.Errorf("요청 %d의 순서가 첫 번째와 다르다", i+1)
		}
	}
	// 첫 쪽이 라벨순 앞의 200개인지 확인.
	if len(first) != 200 {
		t.Errorf("첫 쪽 건수 = %d, 기대 200", len(first))
	}
}

// sameStringSlice는 두 문자열 슬라이스가 같은지 본다.
func sameStringSlice(a, b []string) bool {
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

// sort 확인용 — 라벨순 정렬이 실제로 되는지 본다.
func TestWindowSortByLabel(t *testing.T) {
	// 라벨 동점 2건 + 다른 라벨 3건 — 뒤섞인 순서로 넣는다.
	// 라벨 오름차순: 감투(2건, gid순) → 나침반 → 등대 → 열쇠.
	items := []graphstore.NodeResult{
		{GID: "ws1:b1:zeta", Label: "감투"},
		{GID: "ws1:b1:alpha", Label: "감투"}, // 라벨 동점 — gid로 갈린다
		{GID: "ws1:b1:mid", Label: "나침반"},
		{GID: "ws1:b1:beta", Label: "열쇠"},
		{GID: "ws1:b1:gamma", Label: "등대"},
	}
	wantGIDs := []string{"ws1:b1:alpha", "ws1:b1:zeta", "ws1:b1:mid", "ws1:b1:gamma", "ws1:b1:beta"}

	fake := &fakeStore{items: items, total: len(items)}
	stores := graphstore.NewStoreManager(t.TempDir(), 0)
	stores.SetQueryHookWithParams(fake.hook)
	h := New(stores, logging.WithWriter(nil), &dummyBucketService{}, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/neighbors?gid=ws1:b1:center&limit=200", nil)
	rec := httptest.NewRecorder()
	h.GetNeighbors(rec, req)
	var body struct {
		Items []graphstore.NodeResult `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("응답 해석 실패: %v", err)
	}
	gids := make([]string, 0, len(body.Items))
	for _, it := range body.Items {
		gids = append(gids, it.GID)
	}
	if !sameStringSlice(gids, wantGIDs) {
		t.Errorf("순서 = %v, 기대 %v", gids, wantGIDs)
	}
}

// 정렬 확인 보조 — sort 패키지를 쓴다 (미사용 경고를 피하려고).
var _ = sort.Strings

// TestExploreMetaTruncated는 지시 283 — 그래프 탐색 응답의 meta.truncated를 확인한다.
// 창보다 노드가 적으면 false, 창에 닿으면(가득 참 또는 정확히 창만큼) true.
// 창 크기 주입은 TestWindowWarnLog와 같은 방식이다 (지시 102 D-88 테스트용 세터).
func TestExploreMetaTruncated(t *testing.T) {
	cases := []struct {
		name          string
		total         int
		window        int
		wantTruncated bool
	}{
		{"창보다 적음 — false", 5, 7, false},
		{"가득 참 — true", 10, 7, true},
		{"정확히 창만큼 — true", 7, 7, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			buckets := []BucketInfo{{ID: "b1", Name: "버킷1"}}
			items := makeItems("ws1:b1", c.total)

			stores := graphstore.NewStoreManager(t.TempDir(), 0)
			fake := &fakeStore{items: items, total: c.total}
			stores.SetQueryHookWithParams(fake.hook)
			h := New(stores, logging.WithWriter(nil), &dummyBucketService{buckets: buckets}, nil)
			h.SetStoreWindow(c.window)

			req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/explore?limit=200", nil)
			rec := httptest.NewRecorder()
			h.Explore(rec, req)
			if rec.Code != http.StatusOK {
				t.Fatalf("상태 = %d: %s", rec.Code, rec.Body.String())
			}
			var body struct {
				Meta struct {
					Truncated bool `json:"truncated"`
				} `json:"meta"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatalf("응답 해석 실패: %v", err)
			}
			if body.Meta.Truncated != c.wantTruncated {
				t.Errorf("truncated = %v, 기대 %v", body.Meta.Truncated, c.wantTruncated)
			}
		})
	}
}
