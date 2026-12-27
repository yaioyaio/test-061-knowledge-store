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
