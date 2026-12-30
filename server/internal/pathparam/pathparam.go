// Package pathparam은 경로 매개변수를 읽는 공용 도우미다.
//
// 웹은 encodeURIComponent(gid)로 보낸다 (콜론이 %3A). Go의 http 서버와 chi 라우터는
// 요청 경로에 퍼센트 인코딩이 있으면 chi.URLParam이 매개변수를 풀지 않은 채
// (%3A가 남은 채) 돌려줄 수 있다. 이 도우미는 그 값을 url.PathUnescape로 풀어
// 원래 값(콜론 등)으로 되돌린다.
package pathparam

import (
	"net/http"
	"net/url"

	"github.com/go-chi/chi/v5"
)

// Get은 chi.URLParam으로 경로 매개변수를 읽고 퍼센트 인코딩을 푼다.
// 푼기에 실패하면 원래 값을 그대로 돌려준다 (호출자는 형식 검사를 계속할 수 있다).
func Get(r *http.Request, name string) string {
	raw := chi.URLParam(r, name)
	unescaped, err := url.PathUnescape(raw)
	if err != nil {
		return raw
	}
	return unescaped
}
