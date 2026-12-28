package conftoken

import (
	"encoding/hex"
	"sync"
	"testing"
	"time"
)

// TestIssueConsumeOnce는 발급한 토큰이 같은 조합에서 한 번 통과하고
// 두 번째 사용은 실패하는지 확인한다 (지시 33 — 일회용).
func TestIssueConsumeOnce(t *testing.T) {
	s := New()
	tok := s.Issue([]string{"bkt-a", "bkt-b"}, "bkt-target", nil)

	ok, reason := s.Consume(tok, []string{"bkt-a", "bkt-b"}, "bkt-target")
	if !ok || reason != "" {
		t.Errorf("첫 사용 = (%v, %q), 기대 (true, \"\")", ok, reason)
	}

	ok, reason = s.Consume(tok, []string{"bkt-a", "bkt-b"}, "bkt-target")
	if ok || reason != "unknown" {
		t.Errorf("두 번째 사용 = (%v, %q), 기대 (false, \"unknown\")", ok, reason)
	}
}

// TestConsumeDifferentCombo는 다른 버킷 조합에서 토큰이 실패하는지 확인한다.
// 현재 코드 규칙: 소스 순서는 정렬 후 비교 — 순서만 바꾼 것은 같은 조합 (지시 33 고정).
func TestConsumeDifferentCombo(t *testing.T) {
	s := New()

	// 서로 다른 소스 조합 → 실패.
	tok := s.Issue([]string{"bkt-a", "bkt-b"}, "bkt-target", nil)
	ok, reason := s.Consume(tok, []string{"bkt-a", "bkt-c"}, "bkt-target")
	if ok || reason != "mismatch" {
		t.Errorf("다른 소스 조합 = (%v, %q), 기대 (false, \"mismatch\")", ok, reason)
	}

	// 다른 대상 조합 → 실패.
	tok = s.Issue([]string{"bkt-a", "bkt-b"}, "bkt-target", nil)
	ok, reason = s.Consume(tok, []string{"bkt-a", "bkt-b"}, "bkt-other")
	if ok || reason != "mismatch" {
		t.Errorf("다른 대상 = (%v, %q), 기대 (false, \"mismatch\")", ok, reason)
	}

	// 소스 개수 다름 → 실패.
	tok = s.Issue([]string{"bkt-a", "bkt-b"}, "bkt-target", nil)
	ok, reason = s.Consume(tok, []string{"bkt-a"}, "bkt-target")
	if ok || reason != "mismatch" {
		t.Errorf("소스 개수 다름 = (%v, %q), 기대 (false, \"mismatch\")", ok, reason)
	}

	// 소스 순서만 바꾼 것 = 같은 조합 (현재 규칙 고정 — 정렬 후 비교).
	tok = s.Issue([]string{"bkt-a", "bkt-b"}, "bkt-target", nil)
	ok, reason = s.Consume(tok, []string{"bkt-b", "bkt-a"}, "bkt-target")
	if !ok || reason != "" {
		t.Errorf("소스 순서만 변경 = (%v, %q), 기대 (true, \"\") — 같은 조합", ok, reason)
	}
}

// TestConsumeExpired는 시간 주입으로 만료 검증을 확인한다 (지시 33).
// 5분 1초 뒤 → 실패(expired), 4분 59초 → 통과.
func TestConsumeExpired(t *testing.T) {
	// 케이스 1: 4분 59초 뒤 — 아직 유효.
	s := New()
	base := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
	s.SetNow(func() time.Time { return base })
	tok := s.Issue([]string{"bkt-a"}, "bkt-target", nil)
	s.SetNow(func() time.Time { return base.Add(4*time.Minute + 59*time.Second) })
	ok, reason := s.Consume(tok, []string{"bkt-a"}, "bkt-target")
	if !ok || reason != "" {
		t.Errorf("4분 59초 뒤 = (%v, %q), 기대 (true, \"\")", ok, reason)
	}

	// 케이스 2: 5분 1초 뒤 — 만료.
	s2 := New()
	s2.SetNow(func() time.Time { return base })
	tok2 := s2.Issue([]string{"bkt-a"}, "bkt-target", nil)
	s2.SetNow(func() time.Time { return base.Add(5*time.Minute + 1*time.Second) })
	ok, reason = s2.Consume(tok2, []string{"bkt-a"}, "bkt-target")
	if ok || reason != "expired" {
		t.Errorf("5분 1초 뒤 = (%v, %q), 기대 (false, \"expired\")", ok, reason)
	}
}

// TestIssueRandomness는 서로 다른 발급 두 건의 토큰이 다르고
// 길이가 32바이트 이상의 무작위에서 나온 값인지 확인한다 (지시 33).
func TestIssueRandomness(t *testing.T) {
	s := New()
	t1 := s.Issue([]string{"bkt-a"}, "t1", nil)
	t2 := s.Issue([]string{"bkt-a"}, "t2", nil)
	if t1 == t2 {
		t.Errorf("두 발급 토큰이 동일: %q", t1)
	}
	if len(t1) != 64 {
		t.Errorf("토큰 길이 = %d(hex 자), 기대 64 (32바이트)", len(t1))
	}
	if _, err := hex.DecodeString(t1); err != nil {
		t.Errorf("토큰이 hex가 아님: %v", err)
	}
	// 같은 저장소에서 두 번 발급해도 각 토큰은 독립적으로 무작위여야 한다.
	seen := map[string]bool{}
	for i := 0; i < 100; i++ {
		tok := s.Issue([]string{"bkt-a"}, "t", nil)
		if seen[tok] {
			t.Fatalf("i=%d에서 토큰 중복: %q", i, tok)
		}
		seen[tok] = true
	}
}

// TestExpiredPruned는 만료된 항목이 저장소에서 정리되는지 확인한다 (지시 33).
// Issue가 만료 잔여물을 정리한다 (메모리 누수 방지).
func TestExpiredPruned(t *testing.T) {
	s := New()
	base := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
	s.SetNow(func() time.Time { return base })

	// 토큰 3개 발급.
	_ = s.Issue([]string{"bkt-a"}, "t1", nil)
	_ = s.Issue([]string{"bkt-b"}, "t2", nil)
	_ = s.Issue([]string{"bkt-c"}, "t3", nil)

	s.mu.Lock()
	n := len(s.tokens)
	s.mu.Unlock()
	if n != 3 {
		t.Fatalf("발급 후 저장 항목 수 = %d, 기대 3", n)
	}

	// 10분 뒤 — 모두 만료. 새 발급 1건이 정리 로직을 태운다.
	s.SetNow(func() time.Time { return base.Add(10 * time.Minute) })
	_ = s.Issue([]string{"bkt-z"}, "t4", nil)

	s.mu.Lock()
	n = len(s.tokens)
	s.mu.Unlock()
	if n != 1 {
		t.Errorf("만료 정리 후 저장 항목 수 = %d, 기대 1", n)
	}
}

// TestConcurrentUse는 동시 호출 100건에서 경합이 없는지 확인한다 (지시 33, -race).
// 발급·소진·무효화가 겹쳐도 토큰은 정확히 한 번만 통과해야 한다.
func TestConcurrentUse(t *testing.T) {
	s := New()
	tok := s.Issue([]string{"bkt-a", "bkt-b"}, "bkt-target", nil)

	var mu sync.Mutex
	passed := 0
	var wg sync.WaitGroup
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ok, _ := s.Consume(tok, []string{"bkt-a", "bkt-b"}, "bkt-target")
			if ok {
				mu.Lock()
				passed++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if passed != 1 {
		t.Errorf("100건 동시 소진에서 통과 수 = %d, 기대 정확히 1", passed)
	}

	// 발급 경합도 확인 — 동시에 발급해도 토큰이 중복되지 않는다.
	toks := make([]string, 100)
	var wg2 sync.WaitGroup
	for i := 0; i < 100; i++ {
		wg2.Add(1)
		go func(i int) {
			defer wg2.Done()
			toks[i] = s.Issue([]string{"bkt-x"}, "t", nil)
		}(i)
	}
	wg2.Wait()
	seen := map[string]bool{}
	for _, tok := range toks {
		if seen[tok] {
			t.Fatal("동시 발급에서 토큰 중복")
		}
		seen[tok] = true
	}
}
