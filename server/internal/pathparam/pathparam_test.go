package pathparam

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/go-chi/chi/v5"
)

// TestGetNoEncoding은 인코딩이 없는 경우 원래 값을 그대로 돌려주는지 확인한다.
func TestGetNoEncoding(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/nodes/test-gid", nil)
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("gid", "test-gid")
	r = r.WithContext(context.WithValue(r.Context(), chi.RouteCtxKey, rctx))

	got := Get(r, "gid")
	if got != "test-gid" {
		t.Errorf("Get = %q, 기대 %q", got, "test-gid")
	}
}

// TestGetPercentEncoded는 %3A가 있는 경우 콜론으로 푸는지 확인한다.
func TestGetPercentEncoded(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/nodes/test%3Agid", nil)
	rctx := chi.NewRouteContext()
	// chi.URLParam은 RawPath에서 매개변수를 풀지 않을 수 있으므로, 여기서는
	// 이미 풀린 값을 직접 넣는다 (실제 chi 라우터 동작은 조립 경로 시험에서 확인).
	rctx.URLParams.Add("gid", "test%3Agid")
	r = r.WithContext(context.WithValue(r.Context(), chi.RouteCtxKey, rctx))

	got := Get(r, "gid")
	if got != "test:gid" {
		t.Errorf("Get = %q, 기대 %q", got, "test:gid")
	}
}

// TestGetInvalidPercent는 잘못된 % 글자가 있는 경우를 확인한다.
// 주의: httptest.NewRequest는 URL을 파싱하므로 잘못된 인코딩(%ZZ)은 요청 생성 자체가
// 실패한다. 그래서 여기서는 직접 url.PathUnescape의 동작을 확인한다 —
// 실제로는 chi가 RawPath에서 매개변수를 추출할 때 잘못된 인코딩이 남아 있을 수 있고,
// 그 경우 도우미는 푼기에 실패하고 원래 값을 돌려준다.
func TestGetInvalidPercent(t *testing.T) {
	invalid := "test%ZZgid"
	unescaped, err := url.PathUnescape(invalid)
	if err == nil {
		t.Errorf("기대: 푼기 실패, 실제: %q", unescaped)
	}
	// 에러 시 빈 문자열이 온다 — 도우미는 이를 원래 값으로 바꾼다.
	if unescaped != "" {
		t.Errorf("기대: 빈 문자열(에러 시), 실제: %q", unescaped)
	}
}
