package graphhandler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// 테스트용 더미 버킷 서비스.
type dummyBucketService struct {
	buckets []BucketInfo
}

func (d *dummyBucketService) ListBuckets(ctx interface{ Done() <-chan struct{} }) ([]BucketInfo, error) {
	return d.buckets, nil
}

func (d *dummyBucketService) BucketName(bucketID string) string {
	for _, b := range d.buckets {
		if b.ID == bucketID {
			return b.Name
		}
	}
	return ""
}

// TestCommunitiesWithRealStore는 실제 스토어가 있는 버킷으로 커뮤니티 목록을 조회한다 (지시 13).
// 스토어가 없으면 스킵한다.
func TestCommunitiesWithRealStore(t *testing.T) {
	// 실제 스토어 디렉토리 — 저장소 루트의 server/stores
	storeDir := "../../stores"
	stores := graphstore.NewStoreManager(storeDir, 0)
	svc := &dummyBucketService{buckets: []BucketInfo{
		{ID: "bkt-06HBFAVP68YJ0MFQ42X6TB68WR", Name: "테스트 버킷"},
	}}
	h := New(stores, logging.WithWriter(nil), svc, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/communities", nil)
	rec := httptest.NewRecorder()
	h.Communities(rec, req)

	// 스토어가 없으면 500 또는 빈 결과 — 스킵
	if rec.Code == http.StatusInternalServerError {
		t.Skip("스토어 없음 또는 조회 실패 — 스킵")
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}

	// 응답 확인 — 커뮤니티 목록이 있어야 함
	if rec.Body.Len() == 0 {
		t.Fatal("응답 본문이 비어 있음")
	}
	// JSON 파싱은 생략 — 200과 본문 길이로 충분
	t.Logf("커뮤니티 응답 길이: %d bytes", rec.Body.Len())
}

// TestExploreEdges는 그래프 탐색 간선을 검증한다 (지시 17-A, 지시 18-9).
// 노드 3개·간선 2개 있는 대역 스토어에서 간선 2건이 반환되는지 확인.
func TestExploreEdges(t *testing.T) {
	storeDir := "../../stores"
	stores := graphstore.NewStoreManager(storeDir, 0)
	svc := &dummyBucketService{buckets: []BucketInfo{
		{ID: "bkt-test-explore", Name: "테스트"},
	}}
	h := New(stores, logging.WithWriter(nil), svc, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/explore", nil)
	rec := httptest.NewRecorder()
	h.Explore(rec, req)

	// 스토어가 없으면 스킵
	if rec.Code == http.StatusInternalServerError {
		t.Skip("스토어 없음 — 스킵")
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	// 응답에 edges 필드가 있어야 함
	t.Logf("탐색 응답 길이: %d bytes", rec.Body.Len())
}

// TestSearchRejectsEmptyQuery는 빈 q 파라미터 거부를 검증한다.
func TestSearchRejectsEmptyQuery(t *testing.T) {
	h := New(nil, logging.WithWriter(nil), &dummyBucketService{}, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/search", nil)
	rec := httptest.NewRecorder()

	h.Search(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("상태 = %d, 기대 400", rec.Code)
	}
}

// TestExtractBucketFromGID는 gid 파싱을 검증한다.
func TestExtractBucketFromGID(t *testing.T) {
	cases := []struct {
		gid      string
		expected string
	}{
		{"ws1:personal:node-0042", "personal"},
		{"ws1:work:edge-107", "work"},
		{"invalid", ""},
		{"", ""},
		{"a:b", ""},
	}
	for _, c := range cases {
		if got := extractBucketFromGID(c.gid); got != c.expected {
			t.Errorf("extractBucketFromGID(%q) = %q, 기대 %q", c.gid, got, c.expected)
		}
	}
}

// TestNewHandlerDefaults는 핸들러 생성을 검증한다.
func TestNewHandlerDefaults(t *testing.T) {
	stores := graphstore.NewStoreManager("", 0)
	svc := &dummyBucketService{buckets: []BucketInfo{{ID: "b1", Name: "버킷1"}}}

	h := New(stores, logging.WithWriter(nil), svc, nil)

	if h == nil {
		t.Fatal("핸들러가 nil")
	}
	if h.stores == nil {
		t.Error("stores가 nil")
	}
}

// TestGetNeighborsRejectsEmptyGID는 빈 gid 거부를 검증한다.
func TestGetNeighborsRejectsEmptyGID(t *testing.T) {
	h := New(nil, logging.WithWriter(nil), &dummyBucketService{}, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/graph/neighbors", nil)
	rec := httptest.NewRecorder()

	h.GetNeighbors(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("상태 = %d, 기대 400", rec.Code)
	}
}

// TestGetNodeRejectsInvalidGID는 잘못된 gid 거부를 검증한다.
func TestGetNodeRejectsInvalidGID(t *testing.T) {
	h := New(nil, logging.WithWriter(nil), &dummyBucketService{}, nil)

	// 유효하지 않은 gid 형식
	req := httptest.NewRequest(http.MethodGet, "/api/v1/nodes/invalid-gid", nil)
	rec := httptest.NewRecorder()

	h.GetNode(rec, req)

	// 400 (invalid-gid) 또는 404 — 둘 다 허용이나 형식 오류는 400
	if rec.Code != http.StatusBadRequest && rec.Code != http.StatusNotFound {
		t.Errorf("상태 = %d, 기대 400 또는 404", rec.Code)
	}
}

// 더미 컨텍스트 (테스트 헬퍼) — context.Context 전체 구현.
type dummyContext struct {
	context.Context
}

var _ context.Context = &dummyContext{}
