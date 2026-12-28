// Package apitime 은 API 가 내보내는 시각 문자열을 한 모양으로 만든다.
//
// 명세 2.6절: 모든 시각은 UTC ISO-8601 이고 초 단위다
// (2026-12-26T09:14:03Z). 소수 초·오프셋·공백 구분을 쓰지 않는다.
// 로컬 시간대로의 표시는 클라이언트 책임이다.
//
// 응답 본문(JSON, SSE·알림 페이로드)에 나가는 시각은 전부 이 패키지를 쓴다.
// SQL 에서 시각을 '::text' 로 문자열로 뽑지 않는다 — 그 방법은 DB 세션
// 시간대의 표현을 그대로 내보내 모양이 자리마다 갈린다. 대신 time.Time 으로
// 스캔한 뒤 여기서 문자열로 바꾼다.
package apitime

import (
	"regexp"
	"time"
)

// layout 은 명세 2.6절이 정한 유일한 모양이다 (UTC, 초 단위, 'Z').
const layout = "2006-01-02T15:04:05Z"

// SpecShape 는 명세 2.6절이 정한 모양을 확인하는 정규식이다.
//
// 테스트가 형식을 단언할 때 쓴다 — 모양의 정의를 코드 한 곳에 둔다.
// 매칭 대상은 문자열 전체여야 한다 (^…$).
var SpecShape = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$`)

// Format 은 시각을 명세 2.6절 모양으로 바꾼다.
//
// 들어온 시각의 시간대는 관계없다 — UTC 로 바꿔 내보낸다. 초 단위이므로
// 소수 초는 버려진다(표시를 잃지 않는 값은 아니다 — 명세가 초 단위를 정했다).
func Format(t time.Time) string {
	return t.UTC().Format(layout)
}

// FormatPtr 은 포인터 시각을 명세 2.6절 모양으로 바꾼다.
//
// 값이 없으면(nil) 빈 문자열을 돌려준다. 호출하는 쪽이 그 필드가 없음을
// 어떻게 나타내는지(null, 필드 생략) 이미 정해 두었으므로 그 표현은 여기서
// 바꾸지 않는다 — 이 함수는 모양만 고친다.
func FormatPtr(t *time.Time) string {
	if t == nil {
		return ""
	}
	return Format(*t)
}
