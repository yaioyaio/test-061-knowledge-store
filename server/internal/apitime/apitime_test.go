package apitime

import (
	"regexp"
	"testing"
	"time"
)

// 명세 2.6절이 정한 모양 — 초 단위, 'Z' 로 끝남, 소수 초·오프셋 없음.
var specShape = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$`)

// TestFormatIsUTCSecondsZ는 포맷이 명세 2.6절 모양인지 검증한다.
//
// 로컬 시간대·소수 초·오프셋이 있는 시각을 넣어도 같은 모양이 나와야 한다.
func TestFormatIsUTCSecondsZ(t *testing.T) {
	cases := []struct {
		name string
		in   time.Time
	}{
		{"UTC 정각", time.Date(2026, 12, 26, 9, 14, 3, 0, time.UTC)},
		{"로컬 시간대", time.Date(2026, 12, 26, 18, 14, 3, 0, time.FixedZone("+09", 9*3600))},
		{"소수 초 있음", time.Date(2026, 12, 26, 9, 14, 3, 123456789, time.UTC)},
		{"나노초 있음", time.Date(2026, 12, 26, 9, 14, 3, 999999999, time.FixedZone("+09", 9*3600))},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := Format(tc.in)
			if !specShape.MatchString(got) {
				t.Errorf("Format = %q — 명세 2.6절 모양(UTC 초 단위 'Z')이 아니다", got)
			}
			if len(got) != 20 {
				t.Errorf("Format = %q — 길이 %d, 기대 20", got, len(got))
			}
		})
	}
}

// TestFormatConvertsToUTC는 시간대가 달라도 같은 시각을 내보내는지 검증한다.
func TestFormatConvertsToUTC(t *testing.T) {
	utc := time.Date(2026, 12, 26, 9, 14, 3, 0, time.UTC)
	seoul := utc.In(time.FixedZone("+09", 9*3600))

	if got, want := Format(seoul), Format(utc); got != want {
		t.Errorf("로컬 시간대 시각의 포맷 = %q, UTC 시각의 포맷 = %q — 달라지면 안 됨", got, want)
	}
	if got := Format(seoul); got != "2026-12-26T09:14:03Z" {
		t.Errorf("Format = %q, 기대 2026-12-26T09:14:03Z", got)
	}
}

// TestFormatPtrNilIsEmpty는 값이 없을 때 빈 문자열을 돌려주는지 검증한다.
//
// 빈 문자열을 어떻게 나타낼지는 호출하는 쪽이 정한다(이 함수는 모양만 고친다).
func TestFormatPtrNilIsEmpty(t *testing.T) {
	if got := FormatPtr(nil); got != "" {
		t.Errorf("FormatPtr(nil) = %q, 기대 빈 문자열", got)
	}

	// +09 의 09:14:03 은 UTC 00:14:03 이다 — UTC 로 바뀌고 소수 초는 버려진다.
	at := time.Date(2026, 12, 26, 9, 14, 3, 500000000, time.FixedZone("+09", 9*3600))
	if got := FormatPtr(&at); got != "2026-12-26T00:14:03Z" {
		t.Errorf("FormatPtr = %q, 기대 2026-12-26T00:14:03Z (UTC 로 바꾸고 소수 초 버림)", got)
	}
}
