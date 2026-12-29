// 지시 98 D-84 — 멱등 키 규칙 단위 테스트 (명세 2.5절).
//
// 여기서 지키는 것: 헤더 없음은 기존 동작, 글자·길이 규칙, 대상 비교.
// 실제 행 저장은 격리 스키마 테스트(cmd/studio 의 흐름 L)가 본다.
package idempotency

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestNoHeaderIsAllowed(t *testing.T) {
	r := httptest.NewRequest(http.MethodPost, "/api/v1/backups", nil)

	key, ok := FromRequest(r)
	if !ok {
		t.Fatal("헤더가 없으면 통과해야 한다 — 기존 동작과 같아야 한다")
	}
	if key != "" {
		t.Errorf("헤더가 없으면 빈 문자열이어야 한다: %q", key)
	}
}

func TestEmptyHeaderIsTreatedAsAbsent(t *testing.T) {
	// 빈 값은 저장하지 않는다 — 빈 문자열 키를 열에 넣으면 모든 빈 요청이
	// 한 잡을 공유하게 된다.
	r := httptest.NewRequest(http.MethodPost, "/api/v1/backups", nil)
	r.Header.Set(HeaderName, "")

	key, ok := FromRequest(r)
	if !ok || key != "" {
		t.Errorf("빈 값은 헤더 없음과 같은 뜻이어야 한다: 키=%q 통과=%v", key, ok)
	}
}

func TestValidKeys(t *testing.T) {
	// 명세 2.5절이 허용하는 글자와 경계 길이를 모두 본다.
	good := []string{
		"a",                                    // 최소 길이
		strings.Repeat("a", MaxKeyLength),      // 최대 길이
		"job-2026_12.29:01",                    // 다섯 기호를 모두 쓴 값
		"ABCDEF0123456789",                     // 영문 대소문자·숫자
		"00000000-0000-0000-0000-000000000000", // 형식 잡는 쪽에서도 쓰는 모양
	}
	for _, k := range good {
		if !Valid(k) {
			t.Errorf("허용이어야 한다(길이 %d): %q", len(k), k)
		}
	}
}

func TestInvalidKeys(t *testing.T) {
	// 어기는 것들 — 호출자가 400 으로 보낸다.
	bad := map[string]string{
		"":                                  "빈 값",
		strings.Repeat("a", MaxKeyLength+1): "최대 길이 초과",
		"한글 키":                              "영문 아닌 글자",
		"키 with space":                      "공백",
		"key/with/slash":                    "슬래시",
		"key@host":                          "앳표시",
		"key\nwith newline":                 "줄바꿈",
		"key=1":                             "등호",
		"key#1":                             "파운드 기호",
		"key,1":                             "쉼표",
		"key;1":                             "세미콜론",
		"key%20":                            "퍼센트 인코딩 흔적",
	}
	for k, why := range bad {
		if Valid(k) {
			t.Errorf("거부해야 한다(%s): %q", why, k)
		}
	}
}

func TestFromRequestRejectsBadKey(t *testing.T) {
	r := httptest.NewRequest(http.MethodPost, "/api/v1/backups", nil)
	r.Header.Set(HeaderName, "나쁜 키")

	key, ok := FromRequest(r)
	if ok {
		t.Error("규칙을 어기면 통과하지 않아야 한다")
	}
	if key != "" {
		t.Errorf("거부한 키는 값으로 내보내지 않아야 한다: %q", key)
	}
}

func TestSameTarget(t *testing.T) {
	cases := []struct {
		name     string
		existing []string
		new      []string
		want     bool
	}{
		{"같음", []string{"b1", "document"}, []string{"b1", "document"}, true},
		{"버킷이 다름", []string{"b1", "document"}, []string{"b2", "document"}, false},
		{"종류가 다름", []string{"b1", "document"}, []string{"b1", "repository"}, false},
		{"개수가 다름", []string{"b1"}, []string{"b1", "document"}, false},
		{"빈 목록은 서로 같음", nil, nil, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := SameTarget(c.existing, c.new); got != c.want {
				t.Errorf("SameTarget = %v, 기대 %v", got, c.want)
			}
		})
	}
}
