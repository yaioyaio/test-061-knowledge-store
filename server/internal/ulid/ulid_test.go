package ulid

import (
	"strings"
	"testing"
	"time"
)

// TestNewGenerates26CharCrockford는 생성값이 26자이고 크록포드 알파벳만 쓰는지 검증한다.
func TestNewGenerates26CharCrockford(t *testing.T) {
	id := New()
	if len(id) != Length {
		t.Fatalf("길이가 %d자가 아님: %q", Length, id)
	}
	for _, c := range id {
		if c > 255 || crockfordDecode[c] < 0 {
			t.Fatalf("크록포드 아닌 문자 포함: %q", id)
		}
	}
}

// TestNewIsTimeSortable은 시각순 생성값이 문자열순으로도 시간순인지 검증한다.
// ULID의 핵심 보장 — 정렬 가능·시간순 (API 명세 §2.2).
func TestNewIsTimeSortable(t *testing.T) {
	base := time.Date(2026, 12, 27, 9, 0, 0, 0, time.UTC)
	earlier := NewWithTime(base)
	later := NewWithTime(base.Add(1 * time.Millisecond))
	if earlier >= later {
		t.Fatalf("시간순 정렬 실패: earlier=%q later=%q", earlier, later)
	}
}

// TestNewIsRandomWithinSameMillisecond는 같은 밀리초 내 생성값이 다른지 검증한다.
// NewWithTime은 시각만 고정하고 랜덤은 매번 새로 받으므로 중복 없어야 한다.
// (이전 결함: 인코더가 Bit(0)만 읽어 랜덤 하위 1비트만 반영 — Mod 32로 수정 후 검증)
func TestNewIsRandomWithinSameMillisecond(t *testing.T) {
	base := time.Date(2026, 12, 27, 9, 0, 0, 0, time.UTC)
	seen := make(map[string]bool)
	for i := 0; i < 100; i++ {
		id := NewWithTime(base)
		if seen[id] {
			t.Fatalf("같은 밀리초에서 중복 생성: %q", id)
		}
		seen[id] = true
	}
}

// TestNewWithTimeRandomPortitionIsFull은 랜덤 80비트가 전체 폭으로 쓰는지 검증한다.
// 인코더가 하위 비트만 읽으면 결과 문자가 제한된 알파벳에만 머문다.
func TestNewWithTimeRandomPortitionIsFull(t *testing.T) {
	base := time.Date(2026, 12, 27, 9, 0, 0, 0, time.UTC)
	chars := make(map[byte]bool)
	for i := 0; i < 200; i++ {
		id := NewWithTime(base)
		for j := 0; j < len(id); j++ {
			chars[id[j]] = true
		}
	}
	// 크록포드 알파벳 32종 중 상당수가 나타나야 전체 비트가 쓰인 것
	if len(chars) < 20 {
		t.Fatalf("사용 문자 %d종 — 랜덤 비트가 전체 폭으로 쓰이지 않음", len(chars))
	}
}

// TestParseRejectsInvalidFormat은 잘못된 형식 거절을 검증한다.
func TestParseRejectsInvalidFormat(t *testing.T) {
	cases := []string{
		"",                                 // 빈 문자열
		"short",                            // 길이 부족
		"01J8ZK3M9QABCDEFGHJKMNPQRSTVWXY!", // 길이 27 + 잘못된 문자
		"01J8ZK3M9QABCDEFGHJKMNPQRSTVWXX",  // 잘못된 문자 X (크록포드 제외)
		"01J8ZK3M9QABCDEFGHJKMNPQRSTVWY",   // 길이 25
	}
	for _, c := range cases {
		if _, err := Parse(c); err == nil {
			t.Errorf("거절 실패: %q", c)
		}
	}
}

// TestParseAcceptsValidULID는 유효한 ULID 수용을 검증한다.
func TestParseAcceptsValidULID(t *testing.T) {
	id := New()
	got, err := Parse(id)
	if err != nil {
		t.Fatalf("유효한 ULID 거절: %q — %v", id, err)
	}
	if got != strings.ToUpper(id) {
		t.Fatalf("정규화 실패: %q → %q", id, got)
	}
}

// TestPrefixFormat은 접두사 형식이 API 명세 §2.2 표와 맞는지 검증한다.
func TestPrefixFormat(t *testing.T) {
	id := New()
	cases := []struct {
		prefix string
		want   string
	}{
		{"ws", "ws-" + id},
		{"bkt", "bkt-" + id},
		{"job", "job-" + id},
		{"bkp", "bkp-" + id},
	}
	for _, c := range cases {
		got := Prefix(c.prefix, id)
		if got != c.want {
			t.Errorf("Prefix(%q) = %q, 기대 %q", c.prefix, got, c.want)
		}
	}
}
