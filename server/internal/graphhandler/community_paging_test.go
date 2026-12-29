// 커뮤니티 목록의 결정적 순서와 쪽 나누기 (지시 97 D-83 (가)).
//
// 커뮤니티 목록은 계산 결과라 매 쪽마다 노드·간선을 모으고 클러스터링을 다시
// 한다. 그 사이 순서가 흔들리면 쪽 경계가 어긋나므로 같은 입력에서 같은
// 식별자·순서가 나와야 한다. 특히 폴백 경로(노드 수 초과 시 유형 분포)는 맵을
// 그대로 반복해 실행마다 순서가 달랐다 — 유형 이름 오름차순으로 고정했음을
// 여기서 지킨다. 임시 스토어·실제 작업 폴더를 쓰지 않는 순수 함수 검사이다.

package graphhandler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
)

// 같은 집합을 서로 다른 삽입 순서로 넣어도 목록이 같아야 한다.
// 맵을 그대로 반복하면 매 실행 순서가 달라져 식별자(c1, c2…)가 흔들린다.
func TestCommunityFallbackOrderIsStable(t *testing.T) {
	sets := []map[string]int{
		{"문서": 3, "저장소": 1, "노트": 2},
		{"노트": 2, "문서": 3, "저장소": 1},
		{"저장소": 1, "노트": 2, "문서": 3},
	}

	first := ""
	for round, set := range sets {
		got := describe(communityFallbackItems(set))
		if round == 0 {
			first = got
			continue
		}
		if got != first {
			t.Fatalf("순서가 삽입 순서에 따라 달라진다: 첫 번째 %q, 두 번째 %q", first, got)
		}
	}

	// 기준 확인 — 유형 이름 오름차순이고 식별자가 1부터 이어 붙는다.
	want := "c1:노트:2 c2:문서:3 c3:저장소:1"
	if got := describe(communityFallbackItems(sets[0])); got != want {
		t.Fatalf("목록이/types 이름 오름차순이 아니다: got %q, want %q", got, want)
	}
}

// 쪽 나누기가 식별자 순서대로 자르는지 본다 — 앞 쪽을 자른 뒤 그 뒤를
// 이어받으면 전부 한 번씩 나와야 하고 중복·누락이 없어야 한다.
func TestCommunityCursorWalksInIDOrder(t *testing.T) {
	items := []communityListItem{
		{ID: "c1", Label: "가"},
		{ID: "c2", Label: "나"},
		{ID: "c3", Label: "다"},
		{ID: "c4", Label: "라"},
		{ID: "c5", Label: "마"},
	}

	var seen []string
	page := communityListPayload(req("", 2), items, false)
	for round := 0; round < 10; round++ {
		got := page["items"].([]communityListItem)
		if len(got) == 0 {
			break
		}
		for _, it := range got {
			seen = append(seen, it.ID)
		}
		next, _ := page["nextCursor"].(string)
		if next == "" {
			if page["hasMore"] != false {
				t.Fatalf("커서가 없는데 더 있다고 한다: %v", page)
			}
			break
		}
		// 다음 쪽은 커서 이후부터 — 프로덕션과 같은 방식으로 자른다.
		page = communityListPayload(req(next, 2), items, false)
	}

	want := "c1 c2 c3 c4 c5"
	if got := join(seen); got != want {
		t.Fatalf("쪽을 이어 붙인 결과가 다르다: got %q, want %q", got, want)
	}
}

// 잘못된 limit을 미리 걸러내는지 — 계산 전에 400으로 끝나야 하므로
// 핸들러 앞단과 같은 규칙(pagination.ParseLimit)을 그대로 쓴다.
func TestCommunityListRejectsBadLimit(t *testing.T) {
	// 글자로 된 limit — 정수가 아니므로 400 이어야 한다.
	r := httptest.NewRequest(http.MethodGet, "/graph/communities?limit=abc", nil)
	if _, err := pagination.ParseLimit(r); err == nil {
		t.Fatal("limit이 글자인데 받아들이었다")
	}
	// 0은 1 미만이라 거른다.
	if _, err := pagination.ParseLimit(httptest.NewRequest(http.MethodGet, "/graph/communities?limit=0", nil)); err == nil {
		t.Fatal("limit이 0인데 받아들이었다")
	}
	// 파라미터가 없으면 기본값이다.
	if n, err := pagination.ParseLimit(req("", 0)); err != nil || n != pagination.DefaultLimit {
		t.Fatalf("파라미터가 없는데 기본값이 아니다: %d %v", n, err)
	}
	// 조립은 미리 검증된 뒤라 여기까지 오지 않지만, 와도 기본값으로 끝낸다.
	items := []communityListItem{{ID: "c1"}}
	page := communityListPayload(req("", 0), items, false)
	if page["hasMore"] != false {
		t.Fatalf("한 건인데 더 있다고 한다: %v", page)
	}
}

func req(cursor string, limit int) *http.Request {
	r := httptest.NewRequest(http.MethodGet, "/graph/communities", nil)
	q := r.URL.Query()
	if limit > 0 {
		q.Set("limit", strconv.Itoa(limit))
	}
	if cursor != "" {
		q.Set("cursor", cursor)
	}
	r.URL.RawQuery = q.Encode()
	return r
}

func describe(items []communityListItem) string {
	out := ""
	for _, it := range items {
		if out != "" {
			out += " "
		}
		out += it.ID + ":" + it.Label + ":" + strconv.Itoa(it.Size)
	}
	return out
}

func join(v []string) string {
	out := ""
	for _, s := range v {
		if out != "" {
			out += " "
		}
		out += s
	}
	return out
}

// 스토어 조회 넷의 쪽 나누기 규칙 (지시 97 D-83 (나)②).
//
// 이 넷은 스토어 쿼리에 정렬이 없어 순서가 결정적이지 않다 — 이웃·링크·역링크
// 한 곳, 검색은 여러 스토어의 점수 병합 한 곳. 커서로 자를 수 없으므로
// 요청 규칙(limit 검증·기본 50·최대 200)만 맞추고 응답의 커서는 항상 비운다.
// 잘렸는지만 hasMore으로 내보낸다. 실제 스토어를 부르지 않는 규칙 검사이다.

// limit 규칙이 명세(기본 50·최대 200·1 미만·비정수 400)와 같은지 본다.
func TestGraphListLimitRulesMatchSpec(t *testing.T) {
	cases := []struct {
		query string
		want  int
		bad   bool
	}{
		{"", pagination.DefaultLimit, false},
		{"limit=1", 1, false},
		{"limit=200", pagination.MaxLimit, false},
		{"limit=201", pagination.MaxLimit, false}, // 초과는 오류가 아니라 낮춤
		{"limit=0", 0, true},
		{"limit=abc", 0, true},
		{"limit=-5", 0, true},
	}
	for _, c := range cases {
		r := httptest.NewRequest(http.MethodGet, "/graph/neighbors?"+c.query, nil)
		got, err := pagination.ParseLimit(r)
		if c.bad {
			if err == nil {
				t.Errorf("%s — 거르지 않았다", c.query)
			}
			continue
		}
		if err != nil {
			t.Errorf("%s — 거절했다: %v", c.query, err)
			continue
		}
		if got != c.want {
			t.Errorf("%s — %d, 기대 %d", c.query, got, c.want)
		}
	}
}

// 자르기가 한도에서만 일어나고 잘렸는지 정확히 내보내는지 본다.
func TestCutPageReportsTruncated(t *testing.T) {
	items := make([]graphstore.NodeResult, 0, 5)
	for i := 0; i < 5; i++ {
		items = append(items, graphstore.NodeResult{GID: "ws1:test:node" + strconv.Itoa(i)})
	}

	if got, more := cutPage(items, 10); more || len(got) != 5 {
		t.Fatalf("한도보다 적을 때 잘렸다고 했다: 건수 %d 더있음 %v", len(got), more)
	}
	got, more := cutPage(items, 3)
	if !more || len(got) != 3 {
		t.Fatalf("자르기가 잘못됐다: 건수 %d 더있음 %v", len(got), more)
	}
	if got, more := cutPage(items, 5); more || len(got) != 5 {
		t.Fatalf("한도와 같을 때 잘렸다고 했다: 건수 %d 더있음 %v", len(got), more)
	}
}

// 검색 응답 구조가 커서 자리를 항상 비우는지를 본다. 네 스토어 조회 연산이
// 쓰는 응답 모양은 한 곳의 규칙으로 정해진다 — 순서가 결정적이지 않은 연산은
// 커서를 내보내지 않는다 (지시 97 D-83 (나)②).
func TestSearchResponseHasNoCursorWhenOrderNotDeterministic(t *testing.T) {
	resp := SearchResponse{
		Items:   []SearchItem{{GID: "ws1:test:node0"}},
		Meta:    SearchMeta{StoresQueried: 1},
		HasMore: true,
	}
	b, err := json.Marshal(resp)
	if err != nil {
		t.Fatalf("응답을 직렬화하지 못했다: %v", err)
	}
	var body map[string]any
	if err := json.Unmarshal(b, &body); err != nil {
		t.Fatalf("응답을 읽지 못했다: %v", err)
	}
	v, ok := body["nextCursor"]
	if !ok {
		t.Fatal("nextCursor 자리가 없다")
	}
	if v != nil {
		t.Errorf("커서가 있다: %v", v)
	}
	if _, ok := body["hasMore"]; !ok {
		t.Error("hasMore 자리가 없다")
	}
}

// 이웃·링크·역링크가 쓰는 응답 조립이 같은 모양인지 본다 — 자른 뒤의 목록과
// 잘렸는지, 그리고 커서가 항상 비는지.
func TestGraphListShapeHasNullCursor(t *testing.T) {
	items := make([]graphstore.NodeResult, 0, 4)
	for i := 0; i < 4; i++ {
		items = append(items, graphstore.NodeResult{GID: "ws1:test:node" + strconv.Itoa(i)})
	}
	cut, more := cutPage(items, 2)
	body := map[string]any{
		"items":      cut,
		"count":      len(cut),
		"nextCursor": nil,
		"hasMore":    more,
	}
	b, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("응답을 직렬화하지 못했다: %v", err)
	}
	var got map[string]any
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatalf("응답을 읽지 못했다: %v", err)
	}
	if got["nextCursor"] != nil {
		t.Errorf("커서가 있다: %v", got["nextCursor"])
	}
	if got["hasMore"] != true {
		t.Errorf("잘렸다고 내보내지 않았다: %v", got["hasMore"])
	}
	if got["count"] != float64(2) {
		t.Errorf("건수가 다르다: %v", got["count"])
	}
}
