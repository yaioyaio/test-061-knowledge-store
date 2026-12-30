// wikihandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.4 기준: 위키 페이지 목록·본문 조회.
// 위키 생성은 그래프 연동 필요 — 현재는 nil GraphStore로 503 반환 확인.

package wikihandler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
)

const testDatabaseURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"

func setup(t *testing.T) *Handler {
	t.Helper()

	pool, err := testdb.NewIsolatedE(t)
	if err != nil {
		// DB가 없거나 스키마를 만들 수 없으면 건너뛴다 — 기존과 같은 환경 조건.
		t.Skipf("격리 스키마를 만들 수 없음 (스킵): %v", err)
	}
	testdb.SeedWorkspaceT(t, pool)

	return New(pool, logging.New(), nil)
}

func do(t *testing.T, h *Handler, method, path, paramKey, paramValue string) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequest(method, path, nil)
	rec := httptest.NewRecorder()

	rctx := chi.NewRouteContext()
	if paramKey != "" {
		rctx.URLParams.Add(paramKey, paramValue)
	}
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))

	handled := true
	switch {
	case method == "GET" && path == "/wiki/pages":
		h.ListPages(rec, req)
	case method == "GET" && strings.Contains(path, "/wiki/pages/"):
		h.GetPage(rec, req)
	case method == "POST" && path == "/wiki/generate":
		h.Generate(rec, req)
	default:
		handled = false
	}
	if !handled {
		t.Fatalf("테스트 라우팅 실패: %s %s", method, path)
	}
	return rec
}

func problemType(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	if ct := rec.Header().Get("Content-Type"); ct != "application/problem+json" {
		t.Errorf("Content-Type = %q, 기대 application/problem+json", ct)
	}
	var p struct {
		Type   string `json:"type"`
		Status int    `json:"status"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatalf("problem 파싱 실패: %v (본문: %s)", err, rec.Body.String())
	}
	if p.Status != rec.Code {
		t.Errorf("problem status = %d, HTTP 코드 = %d — 불일치", p.Status, rec.Code)
	}
	return p.Type
}

// TestListPagesOK는 위키 페이지 목록이 구조화된 응답을 반환하는지 확인한다.
func TestListPagesOK(t *testing.T) {
	h := setup(t)

	rec := do(t, h, "GET", "/wiki/pages", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Items []map[string]any `json:"items"`
		Count int              `json:"count"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Count != len(resp.Items) {
		t.Errorf("count = %d, items 길이 = %d — 불일치", resp.Count, len(resp.Items))
	}
}

// TestGetPageNotFound는 없는 위키 페이지 조회가 404인지 확인한다.
func TestGetPageNotFound(t *testing.T) {
	h := setup(t)

	rec := do(t, h, "GET", "/wiki/pages/notfoundslug", "slug", "notfoundslug")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("상태 = %d, 기대 404", rec.Code)
	}
	problemType(t, rec)
}

// TestGenerateNoGraphStore는 그래프 스토어 미연동 시 503인지 확인한다.
func TestGenerateNoGraphStore(t *testing.T) {
	h := setup(t)

	req := httptest.NewRequest(http.MethodPost, "/wiki/generate", nil)
	rec := httptest.NewRecorder()
	h.Generate(rec, req)

	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("상태 = %d, 기대 503", rec.Code)
	}
	if got := problemType(t, rec); !strings.HasSuffix(got, "/store-unavailable") {
		t.Errorf("problem type = %s, store-unavailable 기대", got)
	}
}

// fakeGraphStore는 테스트용 그래프 스토어다.
type fakeGraphStore struct {
	nodes []graphstore.NodeResult
	err   error
}

func (f *fakeGraphStore) Query(ctx context.Context, bucketID, viewName string, params map[string]any) ([]graphstore.NodeResult, error) {
	if f.err != nil {
		return nil, f.err
	}
	return f.nodes, nil
}

// TestGenerateForBucketOK는 서비스 함수가 위키 페이지를 생성하는지 확인한다 (지시 12-B).
func TestGenerateForBucketOK(t *testing.T) {
	h := setup(t)
	pool := h.pool

	// 테스트 버킷 생성 — 실제 버킷이 있어야 위키 페이지의 bucket_id 외래 키 통과
	// 버킷 ID 형식: bkt-{26자 Crockford Base32 대문자} — 체크 제약: ^bkt-[0-9A-HJKMNPQRSTVWXYZ]{26}$
	bucketID := "bkt-5JF8VJPSXMV5X80MRQ8YFAP2T5" // 정확히 26자, 실측 검증됨
	var workspaceID string
	err := pool.QueryRow(context.Background(),
		"SELECT id FROM workspace LIMIT 1").Scan(&workspaceID)
	if err != nil {
		t.Skipf("워크스페이스 조회 실패 (스킵): %v", err)
	}
	_, err = pool.Exec(context.Background(),
		`INSERT INTO bucket (id, workspace_id, name, state, sort_order) VALUES ($1, $2, $3, 'active', 999)
		 ON CONFLICT (id) DO NOTHING`, bucketID, workspaceID, "위키 테스트 버킷")
	if err != nil {
		t.Skipf("버킷 생성 실패 (스킵): %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			"DELETE FROM wiki_page WHERE bucket_id = $1", bucketID)
		_, _ = pool.Exec(context.Background(),
			"DELETE FROM bucket WHERE id = $1", bucketID)
	})

	// 목 그래프 스토어 주입
	h.graphStores = &fakeGraphStore{
		nodes: []graphstore.NodeResult{
			{GID: "ws1:bkt-wiki-test-1:node1", Label: "개념 A", Type: "concept"},
			{GID: "ws1:bkt-wiki-test-1:node2", Label: "개념 B", Type: "concept"},
		},
	}

	count, slugs, err := h.GenerateForBucket(context.Background(), bucketID)
	if err != nil {
		t.Fatalf("GenerateForBucket 실패: %v", err)
	}
	if count == 0 {
		t.Error("생성된 페이지 수 = 0")
	}
	if len(slugs) != count {
		t.Errorf("슬러그 수 = %d, 생성 수 = %d — 불일치", len(slugs), count)
	}

	// DB에 페이지가 생성됐는지 확인
	var pageCount int
	err = pool.QueryRow(context.Background(),
		"SELECT COUNT(*) FROM wiki_page WHERE bucket_id = $1", bucketID).Scan(&pageCount)
	if err != nil {
		t.Fatalf("페이지 수 조회 실패: %v", err)
	}
	if pageCount != count {
		t.Errorf("DB 페이지 수 = %d, 반환된 생성 수 = %d — 불일치", pageCount, count)
	}
}

// TestGenerateForBucketEmptyGraph는 빈 그래프일 때 0개를 반환하는지 확인한다.
func TestGenerateForBucketEmptyGraph(t *testing.T) {
	h := setup(t)

	h.graphStores = &fakeGraphStore{nodes: []graphstore.NodeResult{}}

	count, slugs, err := h.GenerateForBucket(context.Background(), "bkt-nonexistent")
	if err != nil {
		t.Fatalf("GenerateForBucket 실패: %v", err)
	}
	if count != 0 {
		t.Errorf("생성 수 = %d, 기대 0 (빈 그래프)", count)
	}
	if len(slugs) != 0 {
		t.Errorf("슬러그 수 = %d, 기대 0", len(slugs))
	}
}

// TestGenerateForBucketQueryError는 노드 조회 실패 시 오류를 반환하는지 확인한다.
func TestGenerateForBucketQueryError(t *testing.T) {
	h := setup(t)

	h.graphStores = &fakeGraphStore{err: context.DeadlineExceeded}

	_, _, err := h.GenerateForBucket(context.Background(), "bkt-test")
	if err == nil {
		t.Fatal("오류 기대 — nil 반환됨")
	}
}

// ── 지시 118 D-104 결정 2·3 — 창 경계 따라 읽기와 실패 주입 ──────────────────

// pagingGraphStore는 오프셋·_limit을 지키는 가짜 스토어다 (지시 118 결정 2).
// 전체 노드를 gid 오름차순으로 보관하고, params의 offset/limit 대로 자른다.
// 호출 기록(호출 수·받은 offset)을 남긴다 — 창을 정확히 미는지 확인한다.
type pagingGraphStore struct {
	nodes    []graphstore.NodeResult // gid 오름차순 정렬 보관
	calls    int
	offsets  []int
	failFrom int // 이 호출 횟수(1부터)부터 실패 — 0이면 실패 없음
}

func (f *pagingGraphStore) Query(_ context.Context, _ string, viewName string, params map[string]any) ([]graphstore.NodeResult, error) {
	if viewName != "all_nodes" {
		return nil, nil
	}
	f.calls++
	if f.failFrom > 0 && f.calls >= f.failFrom {
		return nil, context.DeadlineExceeded
	}
	offset, _ := params["offset"].(int)
	limit, _ := params["limit"].(int)
	f.offsets = append(f.offsets, offset)

	if offset >= len(f.nodes) {
		return nil, nil
	}
	end := offset + limit
	if end > len(f.nodes) {
		end = len(f.nodes)
	}
	out := make([]graphstore.NodeResult, end-offset)
	copy(out, f.nodes[offset:end])
	return out, nil
}

// mkSortedNodes는 gid 오름차순인 노드 n개를 만든다.
func mkSortedNodes(n int) []graphstore.NodeResult {
	nodes := make([]graphstore.NodeResult, 0, n)
	for i := 0; i < n; i++ {
		nodes = append(nodes, graphstore.NodeResult{
			GID:   fmt.Sprintf("ws:bkt-window-test:Node-%05d", i),
			Label: fmt.Sprintf("개념-%05d", i),
			Type:  "Concept",
		})
	}
	return nodes
}

// TestGenerateForBucketWindowBoundaries는 창 경계에서 노드가 빠짐없이 읽히는지
// 확인한다 (지시 118 결정 2 — 창을 작게 주입해 경계 시험).
//
// 노드 수 = 창의 1배·1배+1·2배+1일 때:
//   - 모든 노드가 따라 읽힌다 (마지막 창이 짧은 것으로 끝을 안다)
//   - 페이지가 전부 만들어지고 하나도 지워지지 않는다
func TestGenerateForBucketWindowBoundaries(t *testing.T) {
	cases := []struct {
		name    string
		nodes   int
		window  int
		comment string
	}{
		{"1배", 10, 10, "창과 노드 수 같음 — 한 번에 다 읽힘"},
		{"1배+1", 11, 10, "두 번째 창에 1개 — 끝을 정확히 안다"},
		{"2배+1", 21, 10, "세 번째 창에 1개"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := setup(t)
			pool := h.pool
			ctx := context.Background()

			// 테스트 버킷 생성 — 위키 페이지의 bucket_id 외래 키 통과용.
			// 버킷 ID 형식 체크 제약: bkt- 다음 26자 Crockford Base32 대문자
			// (0·1·I·L·O 제외 — [0-9A-HJKMNPQRSTVWXYZ]). 숫자 0·1은 2·3으로,
			// 접두 문자는 전부 허용 문자로 쓴다 (I·L·O 금지 — 실측으로 확인).
			bucketID := "bkt-WNN" + strings.Repeat("2", 20) + fmt.Sprintf("%03d", tc.nodes)
			bucketID = strings.Map(func(r rune) rune {
				switch r {
				case '0':
					return '2'
				case '1':
					return '3'
				}
				return r
			}, bucketID)
			var workspaceID string
			if err := pool.QueryRow(ctx, "SELECT id FROM workspace LIMIT 1").Scan(&workspaceID); err != nil {
				t.Skipf("워크스페이스 조회 실패 (스킵): %v", err)
			}
			if _, err := pool.Exec(ctx,
				`INSERT INTO bucket (id, workspace_id, name, state, sort_order) VALUES ($1, $2, $3, 'active', 998)
				 ON CONFLICT (id) DO NOTHING`, bucketID, workspaceID, "창 경계 시험 버킷"); err != nil {
				t.Skipf("버킷 생성 실패 (스킵): %v", err)
			}
			t.Cleanup(func() {
				_, _ = pool.Exec(context.Background(), "DELETE FROM wiki_page WHERE bucket_id = $1", bucketID)
				_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bucketID)
			})

			store := &pagingGraphStore{nodes: mkSortedNodes(tc.nodes)}
			h.graphStores = store
			h.SetNodeWindow(tc.window)

			count, slugs, err := h.GenerateForBucket(ctx, bucketID)
			if err != nil {
				t.Fatalf("GenerateForBucket 실패: %v", err)
			}

			// 따라 읽기 호출 횟수 — 노드 수/창(내림)+1번이어야 한다.
			// 마지막 창이 짧거나 비어 있어도 한 번 더 호출해야 끝을 안다
			// (지시 118 결정 2 — '창 크기만큼씩 끝까지 따라 읽기').
			wantCalls := tc.nodes/tc.window + 1
			if store.calls != wantCalls {
				t.Errorf("따라 읽기 호출 수 = %d, 기대 %d (offsets: %v)", store.calls, wantCalls, store.offsets)
			}

			// 페이지가 전부 만들어졌는지 — 개념 페이지는 최대 20개라
			// 노드 수 >= 20이면 개념 20 + 커뮤니티 최소 1개 이상.
			// 핵심 단언: 고아 정리가 아무것도 지우지 않았다 — 생성 수 == DB 페이지 수.
			var dbCount int
			if err := pool.QueryRow(ctx,
				"SELECT COUNT(*) FROM wiki_page WHERE bucket_id = $1", bucketID).Scan(&dbCount); err != nil {
				t.Fatalf("페이지 수 조회 실패: %v", err)
			}
			if dbCount != count {
				t.Errorf("DB 페이지 수 = %d, 생성 수 = %d —-created 페이지가 사라짐", dbCount, count)
			}
			if len(slugs) != count {
				t.Errorf("슬러그 수 = %d, 생성 수 = %d — 불일치", len(slugs), count)
			}
			if count == 0 {
				t.Error("생성된 페이지 수 = 0 — 노드가 있는데 페이지가 없음")
			}
			t.Logf("%s: 노드 %d개, 창 %d, 호출 %d회, 페이지 %d개", tc.name, tc.nodes, tc.window, store.calls, count)
		})
	}
}

// TestGenerateForBucketReadFailureKeepsPages는 따라 읽기 도중 조회 실패가
// 나면 아무것도 지우지 않는지 확인한다 (지시 118 결정 3).
//
// 처음 창은 성공하고 두 번째 창에서 실패를 주입한다. 불완전한 집합으로
// 고아 정리를 하면 기존 페이지가 사라지므로, 실패 후 기존 페이지가
// 그대로 남아 있어야 한다.
func TestGenerateForBucketReadFailureKeepsPages(t *testing.T) {
	h := setup(t)
	pool := h.pool
	ctx := context.Background()

	// 버킷 ID 형식 체크 제약: bkt- 다음 26자 Crockford Base32 대문자
	// (0·1·I·L·O 제외). 숫자 0·1은 2·3으로, 접두는 허용 문자로.
	bucketID := "bkt-RDD" + strings.Repeat("2", 20) + "007"
	var workspaceID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace LIMIT 1").Scan(&workspaceID); err != nil {
		t.Skipf("워크스페이스 조회 실패 (스킵): %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO bucket (id, workspace_id, name, state, sort_order) VALUES ($1, $2, $3, 'active', 997)
		 ON CONFLICT (id) DO NOTHING`, bucketID, workspaceID, "읽기 실패 주입 버킷"); err != nil {
		t.Skipf("버킷 생성 실패 (스킵): %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM wiki_page WHERE bucket_id = $1", bucketID)
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bucketID)
	})

	// 시작 상태: 정상 스토어로 한 번 생성한다 — 페이지가 생긴다.
	store := &pagingGraphStore{nodes: mkSortedNodes(5)}
	h.graphStores = store
	h.SetNodeWindow(10)

	count, _, err := h.GenerateForBucket(ctx, bucketID)
	if err != nil {
		t.Fatalf("시작 생성 실패: %v", err)
	}
	if count == 0 {
		t.Fatal("시작 생성 페이지 = 0")
	}

	// 두 번째 창에서 실패하도록 바꾼다 — 노드를 25개로 늘리고 창을 10으로
	// 두면 세 번째 호출(3번째 창)에서 실패한다. 첫 창 성공, 두 번째 창에서
	// 실패를 내도록 failFrom=2.
	store.nodes = mkSortedNodes(25)
	store.failFrom = 2

	_, _, err = h.GenerateForBucket(ctx, bucketID)
	if err == nil {
		t.Fatal("두 번째 창 조회 실패 주입했는데 오류가 nil — 실패 주입이 안 됨")
	}

	// 실패 후에도 기존 페이지가 그대로 남아 있어야 한다 (결정 3).
	var dbCount int
	if err := pool.QueryRow(ctx,
		"SELECT COUNT(*) FROM wiki_page WHERE bucket_id = $1", bucketID).Scan(&dbCount); err != nil {
		t.Fatalf("페이지 수 조회 실패: %v", err)
	}
	if dbCount != count {
		t.Errorf("실패 후 DB 페이지 수 = %d, 시작 페이지 수 = %d — 실패했는데 페이지가 바뀜", dbCount, count)
	}
	t.Logf("읽기 실패 주입: 시작 페이지 %d개, 실패 후 %d개 — 그대로", count, dbCount)
}

// TestWikiPageCommunityID는 목록·상세 응답의 communityId 가
// wiki_page.community_id 열을 그대로 싣는지 확인한다 (지시 292).
// 커뮤니티 페이지("c2")·개념 페이지(gid 꼴)·NULL 세 가지를 넣고
// 목록과 상세에서 각각 그 값·그 값·null 을 본다. 격리 스키마에서만 쓴다.
func TestWikiPageCommunityID(t *testing.T) {
	h := setup(t)
	pool := h.pool
	ctx := context.Background()

	c2 := "c2"
	gid := "ws-local:personal:node-0042"
	rows := []struct {
		id          string
		slug        string
		communityID *string
		want        string // 기대 communityId 문자열 (NULL이면 빈 문자열)
	}{
		{"wkp-AAAAAAAAAAAAAAAAAAAAAAAAAA", "cid-c2-page", &c2, "c2"},
		{"wkp-BBBBBBBBBBBBBBBBBBBBBBBBBB", "cid-gid-page", &gid, gid},
		{"wkp-CCCCCCCCCCCCCCCCCCCCCCCCCC", "cid-null-page", nil, ""},
	}
	for _, r := range rows {
		if _, err := pool.Exec(ctx,
			`INSERT INTO wiki_page (id, slug, title, body_markdown, community_id, generated_at)
			 VALUES ($1, $2, $3, $4, $5, now())`,
			r.id, r.slug, "커뮤니티 ID 확인 "+r.slug, "본문", r.communityID); err != nil {
			t.Fatalf("위키 페이지 삽입 실패 (%s): %v", r.slug, err)
		}
	}
	t.Cleanup(func() {
		for _, r := range rows {
			_, _ = pool.Exec(ctx, "DELETE FROM wiki_page WHERE id = $1", r.id)
		}
	})

	// 목록 — 각 항목의 communityId.
	rec := do(t, h, "GET", "/wiki/pages", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("목록 상태 = %d, 기대 200", rec.Code)
	}
	var list struct {
		Items []struct {
			Slug        string  `json:"slug"`
			CommunityID *string `json:"communityId"`
		} `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatalf("목록 파싱 실패: %v", err)
	}
	bySlug := map[string]*string{}
	for i := range list.Items {
		bySlug[list.Items[i].Slug] = list.Items[i].CommunityID
	}
	for _, r := range rows {
		got, ok := bySlug[r.slug]
		if !ok {
			t.Errorf("목록에 %s 없음", r.slug)
			continue
		}
		switch {
		case r.want == "":
			if got != nil {
				t.Errorf("목록 %s communityId = %q, 기대 null", r.slug, *got)
			}
		case got == nil || *got != r.want:
			t.Errorf("목록 %s communityId = %v, 기대 %q", r.slug, got, r.want)
		}
	}

	// 상세 — 각 페이지의 communityId.
	for _, r := range rows {
		rec := do(t, h, "GET", "/wiki/pages/"+r.slug, "slug", r.slug)
		if rec.Code != http.StatusOK {
			t.Fatalf("상세 %s 상태 = %d, 기대 200", r.slug, rec.Code)
		}
		var d struct {
			CommunityID *string `json:"communityId"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &d); err != nil {
			t.Fatalf("상세 %s 파싱 실패: %v", r.slug, err)
		}
		switch {
		case r.want == "":
			if d.CommunityID != nil {
				t.Errorf("상세 %s communityId = %q, 기대 null", r.slug, *d.CommunityID)
			}
		case d.CommunityID == nil || *d.CommunityID != r.want:
			t.Errorf("상세 %s communityId = %v, 기대 %q", r.slug, d.CommunityID, r.want)
		}
	}
}
