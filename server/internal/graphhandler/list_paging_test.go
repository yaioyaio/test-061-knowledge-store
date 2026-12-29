// 지시 101 D-87 — 스토어 조회 넷의 결정적 순서와 커서 쪽 나누기 단위 검사.
//
// 스토어를 가짜로 바꾼다(graphstore.SetQueryHook) — 순서가 뒤섞인 입력을
// 넣어 핸들러가 정렬·자르기·커서를 올바르게 하는지 본다. 실제 스토어로
// 확인하는 조립 경로는 흐름 K-그래프(cmd/studio)가 한다.
//
// 확인하는 것 (연산마다):
//
//	(가) 같은 요청 5번 — 순서가 같다
//	(나) limit 2로 끝까지 따라가면 전체를 빠짐없이·겹침 없이 읽는다
//	(다) 따라 읽은 순서가 한 번에 읽은 순서와 같다
//	(라) 망가진 커서는 400
//	(마) 동점 항목이 쪽 경계에 걸려도 빠지지 않는다 (검색은 점수 동점)
package graphhandler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// 가짜 스토어 후킹 — 뷰별로 돌려줄 결과를 정한다.
func newFakeSearchHandler(t *testing.T, buckets []BucketInfo, results map[string][]graphstore.NodeResult) *Handler {
	t.Helper()
	stores := graphstore.NewStoreManager(t.TempDir(), 0)
	stores.SetQueryHook(func(bucketID, viewName string) ([]graphstore.NodeResult, error) {
		if viewName == "count_ambiguous" {
			return nil, nil
		}
		return results[bucketID], nil
	})
	return New(stores, logging.WithWriter(nil), &dummyBucketService{buckets: buckets}, nil)
}

// searchBody는 검색 응답에서 읽는 부분이다.
type searchBody struct {
	Items      []SearchItem `json:"items"`
	NextCursor *string      `json:"nextCursor"`
	HasMore    bool         `json:"hasMore"`
}

// gids는 결과의 gid 순서다.
func (b searchBody) gids() []string {
	out := make([]string, 0, len(b.Items))
	for _, it := range b.Items {
		out = append(out, it.GID)
	}
	return out
}

// 같은 equality 비교 — 순서까지 같아야 한다.
func sameOrder(a, b []string) bool {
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

// TestSearchPagingDeterministicOrder는 검색의 (가)~(마)를 확인한다.
// 스토어는 순서가 뒤섞인 결과를 돌려준다 — 핸들러의 정렬이 순서를 결정해야 한다.
func TestSearchPagingDeterministicOrder(t *testing.T) {
	buckets := []BucketInfo{{ID: "b1", Name: "버킷1", SortOrder: 0}}
	// 같은 점수(신뢰도 태그·값이 모두 같음)가 되는 5건을 심는다 —
	// 점수 동점이라 gid 오름차순으로 갈린다. 버킷 1개라 버킷 우선순도 모두 같다.
	results := map[string][]graphstore.NodeResult{
		"b1": {
			{GID: "ws1:b1:e", Label: "라벨E", ConfidenceTag: "EXTRACTED", Confidence: 0.8},
			{GID: "ws1:b1:a", Label: "라벨A", ConfidenceTag: "EXTRACTED", Confidence: 0.8},
			{GID: "ws1:b1:c", Label: "라벨C", ConfidenceTag: "EXTRACTED", Confidence: 0.8},
			{GID: "ws1:b1:b", Label: "라벨B", ConfidenceTag: "EXTRACTED", Confidence: 0.8},
			{GID: "ws1:b1:d", Label: "라벨D", ConfidenceTag: "EXTRACTED", Confidence: 0.8},
		},
	}
	h := newFakeSearchHandler(t, buckets, results)
	wantGIDs := []string{"ws1:b1:a", "ws1:b1:b", "ws1:b1:c", "ws1:b1:d", "ws1:b1:e"}

	call := func(query string) searchBody {
		t.Helper()
		// 기본 limit=2 — 쿼리에 limit이 이미 있으면 그것을 쓴다.
		limit := "2"
		if i := strings.Index(query, "limit="); i >= 0 {
			limit = query[i+6:]
			if j := strings.Index(limit, "&"); j >= 0 {
				limit = limit[:j]
			}
		}
		url := "/api/v1/search?q=라벨&limit=" + limit
		if query != "" {
			url += "&" + query
		}
		req := httptest.NewRequest(http.MethodGet, url, nil)
		rec := httptest.NewRecorder()
		h.Search(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("상태 = %d, 기대 200: %s", rec.Code, rec.Body.String())
		}
		var body searchBody
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("응답 해석 실패: %v", err)
		}
		return body
	}

	// (가) 같은 요청 5번 — 순서가 같다.
	first := call("")
	for i := 0; i < 4; i++ {
		again := call("")
		if !sameOrder(first.gids(), again.gids()) {
			t.Fatalf("(%d)번째 요청의 순서가 다르다: %v vs %v", i+2, first.gids(), again.gids())
		}
	}

	// (나)(다) limit 2로 끝까지 따라가면 전체를 빠짐없이·겹침 없이 읽는다.
	var collected []string
	cursor := ""
	pages := 0
	for page := 0; page < 10; page++ {
		q := ""
		if cursor != "" {
			q = "cursor=" + cursor
		}
		body := call(q)
		collected = append(collected, body.gids()...)
		pages++
		if !body.HasMore {
			if body.NextCursor != nil {
				t.Error("마지막 쪽인데 nextCursor가 있다")
			}
			break
		}
		if body.NextCursor == nil {
			t.Fatal("더 있다고 하면서 nextCursor가 없다")
		}
		cursor = *body.NextCursor
	}
	if pages != 3 {
		t.Errorf("쪽 수 = %d, 기대 3 (5건·한쪽 2건)", pages)
	}
	if !sameOrder(collected, wantGIDs) {
		t.Errorf("따라 읽은 순서 = %v, 기대 %v", collected, wantGIDs)
	}

	// 한 번에 읽은 순서와 같다 (limit 없이).
	all := call("limit=200")
	if !sameOrder(all.gids(), wantGIDs) {
		t.Errorf("한 번에 읽은 순서 = %v, 기대 %v", all.gids(), wantGIDs)
	}
	if all.HasMore {
		t.Error("전부를 읽었는데 hasMore가 참이다")
	}

	// (라) 망가진 커서는 400.
	req := httptest.NewRequest(http.MethodGet, "/api/v1/search?q=라벨&limit=2&cursor=!!아니!!", nil)
	rec := httptest.NewRecorder()
	h.Search(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("망가진 커서 상태 = %d, 기대 400", rec.Code)
	}

	// (마) 동점 항목이 쪽 경계에 걸려도 빠지지 않는다 — 5건 전부 동점이므로
	// 따라 읽은 집합이 전체와 같으면 이를 만족한다 (위 (나)의 집합 확인으로
	// 덮인다). 여기서는 한쪽 크기가 2로 경계가 실제로 생기는지 확인한다.
	if len(first.Items) != 2 {
		t.Errorf("첫 쪽 크기 = %d, 기대 2 (동점 경계가 생기도록)", len(first.Items))
	}
}

// TestSearchPagingTieAtPageBoundary는 점수가 다른 항목과 동점 항목이 섞일 때
// 쪽 경계에서 동점 행이 빠지지 않는지 본다 (지시 101 D-87 (마)의 본 검사).
func TestSearchPagingTieAtPageBoundary(t *testing.T) {
	buckets := []BucketInfo{{ID: "b1", Name: "버킷1"}}
	// 점수 3종: 0.8(2건 동점)·0.7(1건)·0.6(1건) — 한쪽 2건이면 동점 쌍이
	// 쪽 경계에 걸친다 (첫 쪽 = 0.8 쌍, 두 번째 쪽 = 0.7·0.6).
	results := map[string][]graphstore.NodeResult{
		"b1": {
			{GID: "ws1:b1:hi-b", Label: "높음B", ConfidenceTag: "EXTRACTED", Confidence: 0.8},
			{GID: "ws1:b1:hi-a", Label: "높음A", ConfidenceTag: "EXTRACTED", Confidence: 0.8},
			{GID: "ws1:b1:mid", Label: "중간", ConfidenceTag: "INFERRED", Confidence: 0.7},
			{GID: "ws1:b1:lo", Label: "낮음", ConfidenceTag: "OTHER", Confidence: 0.6},
		},
	}
	h := newFakeSearchHandler(t, buckets, results)

	call := func(query string) searchBody {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/search?q=라벨&"+query, nil)
		rec := httptest.NewRecorder()
		h.Search(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("상태 = %d: %s", rec.Code, rec.Body.String())
		}
		var body searchBody
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("응답 해석 실패: %v", err)
		}
		return body
	}

	// 한 쪽 2건 — 첫 쪽은 동점 쌍, 두 번째 쪽은 나머지.
	first := call("limit=2")
	if !sameOrder(first.gids(), []string{"ws1:b1:hi-a", "ws1:b1:hi-b"}) {
		t.Fatalf("첫 쪽 = %v, 기대 동점 쌍 오름차순", first.gids())
	}
	if !first.HasMore || first.NextCursor == nil {
		t.Fatal("첫 쪽에 더 있다고 안 했다")
	}
	second := call("limit=2&cursor=" + *first.NextCursor)
	// 점수 내림차순 — 0.595(mid)가 0.47(lo)보다 앞.
	if !sameOrder(second.gids(), []string{"ws1:b1:mid", "ws1:b1:lo"}) {
		t.Errorf("두 번째 쪽 = %v, 기대 [mid lo] (점수 내림차순)", second.gids())
	}
	if second.HasMore {
		t.Error("두 번째 쪽에 더 있다고 했다")
	}

	// (마) 동점 행이 커서 직전·직후로 갈라져도 빠지지 않는다 — 위 두 쪽을
	// 이어붙이면 전체 4건이 한 번씩 나온다.
	joined := append(first.gids(), second.gids()...)
	want := []string{"ws1:b1:hi-a", "ws1:b1:hi-b", "ws1:b1:mid", "ws1:b1:lo"}
	if !sameOrder(joined, want) {
		t.Errorf("이어붙임 = %v, 기대 %v", joined, want)
	}
}

// graphListBody는 이웃·역링크·나가는 링크 응답에서 읽는 부분이다.
type graphListBody struct {
	Items      []graphstore.NodeResult `json:"items"`
	NextCursor *string                 `json:"nextCursor"`
	HasMore    bool                    `json:"hasMore"`
}

// TestNeighborsPaging은 이웃 조회의 (가)~(마)를 확인한다.
// 스토어는 순서가 뒤섞인 이웃을 돌려준다 — 라벨 오름차순·동점이면 gid 오름차순.
func TestNeighborsPaging(t *testing.T) {
	gid := "ws1:b1:center"
	// 라벨 동점 2건 + 다른 라벨 3건 — 뒤섞인 순서로 넣는다.
	// 라벨 오름차순: 감투(2건, gid순 alpha→zeta) → 나침반 → 등대 → 열쇠.
	shuffled := []graphstore.NodeResult{
		{GID: "ws1:b1:zeta", Label: "감투", Type: "Concept"},
		{GID: "ws1:b1:alpha", Label: "감투", Type: "Concept"}, // 라벨 동점 — gid로 갈린다
		{GID: "ws1:b1:mid", Label: "나침반", Type: "Concept"},
		{GID: "ws1:b1:beta", Label: "열쇠", Type: "Concept"},
		{GID: "ws1:b1:gamma", Label: "등대", Type: "Concept"},
	}
	wantGIDs := []string{"ws1:b1:alpha", "ws1:b1:zeta", "ws1:b1:mid", "ws1:b1:gamma", "ws1:b1:beta"}

	stores := graphstore.NewStoreManager(t.TempDir(), 0)
	stores.SetQueryHook(func(bucketID, viewName string) ([]graphstore.NodeResult, error) {
		if viewName == "neighbors" {
			return shuffled, nil
		}
		return nil, nil
	})
	h := New(stores, logging.WithWriter(nil), &dummyBucketService{}, nil)

	call := func(query string) graphListBody {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/neighbors?gid="+gid+"&"+query, nil)
		rec := httptest.NewRecorder()
		h.GetNeighbors(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("상태 = %d: %s", rec.Code, rec.Body.String())
		}
		var body graphListBody
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("응답 해석 실패: %v", err)
		}
		return body
	}
	gids := func(b graphListBody) []string {
		out := make([]string, 0, len(b.Items))
		for _, it := range b.Items {
			out = append(out, it.GID)
		}
		return out
	}

	// (가) 같은 요청 5번.
	first := call("limit=2")
	for i := 0; i < 4; i++ {
		if !sameOrder(gids(first), gids(call("limit=2"))) {
			t.Fatalf("(%d)번째 요청의 순서가 다르다", i+2)
		}
	}

	// (나)(다) 따라 읽기.
	var collected []string
	cursor := ""
	for page := 0; page < 10; page++ {
		q := "limit=2"
		if cursor != "" {
			q += "&cursor=" + cursor
		}
		body := call(q)
		collected = append(collected, gids(body)...)
		if !body.HasMore {
			break
		}
		if body.NextCursor == nil {
			t.Fatal("더 있다고 하면서 커서가 없다")
		}
		cursor = *body.NextCursor
	}
	if !sameOrder(collected, wantGIDs) {
		t.Errorf("따라 읽은 순서 = %v, 기대 %v", collected, wantGIDs)
	}

	// (라) 망가진 커서 400.
	req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/neighbors?gid="+gid+"&cursor=!!아니!!", nil)
	rec := httptest.NewRecorder()
	h.GetNeighbors(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("망가진 커서 상태 = %d, 기대 400", rec.Code)
	}
}

// TestBacklinksPaging은 역링크의 (가)~(마)를 확인한다.
// 여러 스토어의 결과를 합친 뒤에도 같은 순서가 나와야 한다.
func TestBacklinksPaging(t *testing.T) {
	gid := "ws1:b1:target"
	stores := graphstore.NewStoreManager(t.TempDir(), 0)
	// 버킷 b1·b2 — 두 스토어가 뒤섞인 결과를 낸다. 합친 뒤 라벨순이 되어야 한다.
	stores.SetQueryHook(func(bucketID, viewName string) ([]graphstore.NodeResult, error) {
		switch viewName {
		case "backlinks":
			switch bucketID {
			case "b1":
				return []graphstore.NodeResult{
					{GID: "ws1:b1:zeta", Label: "감투"},
					{GID: "ws1:b1:alpha", Label: "감투"},
				}, nil
			case "b2":
				return []graphstore.NodeResult{
					{GID: "ws2:b2:beta", Label: "열쇠"},
				}, nil
			}
		}
		return nil, nil
	})
	svc := &dummyBucketService{buckets: []BucketInfo{
		{ID: "b1", Name: "버킷1"},
		{ID: "b2", Name: "버킷2"},
	}}
	h := New(stores, logging.WithWriter(nil), svc, nil)
	wantGIDs := []string{"ws1:b1:alpha", "ws1:b1:zeta", "ws2:b2:beta"}

	call := func(query string) graphListBody {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/nodes/"+gid+"/backlinks?"+query, nil)
		rctx := chi.NewRouteContext()
		rctx.URLParams.Add("gid", gid)
		rec := httptest.NewRecorder()
		h.GetBacklinks(rec, req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx)))
		if rec.Code != http.StatusOK {
			t.Fatalf("상태 = %d: %s", rec.Code, rec.Body.String())
		}
		var body graphListBody
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("응답 해석 실패: %v", err)
		}
		return body
	}
	gids := func(b graphListBody) []string {
		out := make([]string, 0, len(b.Items))
		for _, it := range b.Items {
			out = append(out, it.GID)
		}
		return out
	}

	// 한 번에 — 합친 순서가 결정적이다.
	all := call("limit=200")
	if !sameOrder(gids(all), wantGIDs) {
		t.Fatalf("한 번에 읽은 순서 = %v, 기대 %v", gids(all), wantGIDs)
	}

	// 따라 읽기 — 같은 순서.
	var collected []string
	cursor := ""
	for page := 0; page < 10; page++ {
		q := "limit=1"
		if cursor != "" {
			q += "&cursor=" + cursor
		}
		body := call(q)
		collected = append(collected, gids(body)...)
		if !body.HasMore {
			break
		}
		cursor = *body.NextCursor
	}
	if !sameOrder(collected, wantGIDs) {
		t.Errorf("따라 읽은 순서 = %v, 기대 %v", collected, wantGIDs)
	}

	// 망가진 커서 400.
	req := httptest.NewRequest(http.MethodGet, "/nodes/"+gid+"/backlinks?cursor=!!아니!!", nil)
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", gid)
	rec := httptest.NewRecorder()
	h.GetBacklinks(rec, req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx)))
	if rec.Code != http.StatusBadRequest {
		t.Errorf("망가진 커서 상태 = %d, 기대 400", rec.Code)
	}
}

// TestLinksPaging은 나가는 링크의 (가)~(마)를 확인한다.
func TestLinksPaging(t *testing.T) {
	gid := "ws1:b1:source"
	stores := graphstore.NewStoreManager(t.TempDir(), 0)
	stores.SetQueryHook(func(bucketID, viewName string) ([]graphstore.NodeResult, error) {
		if viewName == "links" {
			return []graphstore.NodeResult{
				{GID: "ws1:b1:zeta", Label: "감투"},
				{GID: "ws1:b1:alpha", Label: "감투"},
				{GID: "ws1:b1:beta", Label: "열쇠"},
			}, nil
		}
		return nil, nil
	})
	h := New(stores, logging.WithWriter(nil), &dummyBucketService{}, nil)
	wantGIDs := []string{"ws1:b1:alpha", "ws1:b1:zeta", "ws1:b1:beta"}

	call := func(query string) graphListBody {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/nodes/"+gid+"/links?"+query, nil)
		rctx := chi.NewRouteContext()
		rctx.URLParams.Add("gid", gid)
		rec := httptest.NewRecorder()
		h.GetLinks(rec, req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx)))
		if rec.Code != http.StatusOK {
			t.Fatalf("상태 = %d: %s", rec.Code, rec.Body.String())
		}
		var body graphListBody
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("응답 해석 실패: %v", err)
		}
		return body
	}
	gids := func(b graphListBody) []string {
		out := make([]string, 0, len(b.Items))
		for _, it := range b.Items {
			out = append(out, it.GID)
		}
		return out
	}

	all := call("limit=200")
	if !sameOrder(gids(all), wantGIDs) {
		t.Fatalf("한 번에 읽은 순서 = %v, 기대 %v", gids(all), wantGIDs)
	}

	var collected []string
	cursor := ""
	for page := 0; page < 10; page++ {
		q := "limit=2"
		if cursor != "" {
			q += "&cursor=" + cursor
		}
		body := call(q)
		collected = append(collected, gids(body)...)
		if !body.HasMore {
			break
		}
		cursor = *body.NextCursor
	}
	if !sameOrder(collected, wantGIDs) {
		t.Errorf("따라 읽은 순서 = %v, 기대 %v", collected, wantGIDs)
	}

	req := httptest.NewRequest(http.MethodGet, "/nodes/"+gid+"/links?cursor=!!아니!!", nil)
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", gid)
	rec := httptest.NewRecorder()
	h.GetLinks(rec, req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx)))
	if rec.Code != http.StatusBadRequest {
		t.Errorf("망가진 커서 상태 = %d, 기대 400", rec.Code)
	}
}

// TestNeighborsEmptyLabelFirst는 라벨이 없는 행이 앞쪽에 서는지를 확인한다
// (명세: 라벨이 없는 행은 빈 문자열로 앞쪽에 선다 — 크로스 버킷 대상 보강
// 전에 라벨이 없는 경우).
func TestNeighborsEmptyLabelFirst(t *testing.T) {
	gid := "ws1:b1:center"
	stores := graphstore.NewStoreManager(t.TempDir(), 0)
	stores.SetQueryHook(func(bucketID, viewName string) ([]graphstore.NodeResult, error) {
		if viewName == "neighbors" {
			return []graphstore.NodeResult{
				{GID: "ws1:b1:full", Label: "가득"},
				{GID: "ws1:b1:none", Label: ""},
			}, nil
		}
		return nil, nil
	})
	h := New(stores, logging.WithWriter(nil), &dummyBucketService{}, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/neighbors?gid="+gid+"&limit=200", nil)
	rec := httptest.NewRecorder()
	h.GetNeighbors(rec, req)
	var body graphListBody
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("응답 해석 실패: %v", err)
	}
	if len(body.Items) != 2 {
		t.Fatalf("건수 = %d, 기대 2", len(body.Items))
	}
	if body.Items[0].GID != "ws1:b1:none" {
		t.Errorf("첫 행 = %s, 기대 ws1:b1:none (빈 라벨이 앞)", body.Items[0].GID)
	}
}
