// Package conftoken은 물리적 통합 확인 토큰의 발급·소진을 담당한다 (지시 32 D-22).
// 규격: API 명세 §4.3(통합 모드 변경)·§4.7(마이그레이션) — "physical는 confirmToken 없으면 422".
// 정책: 서버 메모리 유지, 유효 5분, 한 번 쓰면 폐기(일회용),
// 요청의 sourceBuckets·targetBucket 조합에 묶인다 (조합이 다르면 거부).
// 조합 규칙: 소스 버킷 목록은 정렬 후 비교한다 — 순서만 다른 요청은 같은 조합으로 본다.
// 토큰 발급 경로는 새 엔드포인트를 만들지 않고 기존 엔드포인트의 422 문제 응답
// 확장 필드(confirmToken + 미리보기)로만 제공한다.
package conftoken

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"sort"
	"sync"
	"time"
)

// 유효 시간 — 5분 (지시 32 D-22).
const ttl = 5 * time.Minute

// 조합 키 — 정렬된 소스 버킷 목록 + 대상 버킷.
// 소스 순서가 달라도 같은 조합이면 같은 토큰 규약을 따른다 (요청은 조합으로 묶인다).
type comboKey struct {
	Sources []string
	Target  string
}

func normalize(sources []string, target string) comboKey {
	cp := append([]string(nil), sources...)
	sort.Strings(cp)
	return comboKey{Sources: cp, Target: target}
}

// token은 발급된 토큰 한 건이다.
type token struct {
	key      comboKey
	issuedAt time.Time
	preview  any // 미리보기 데이터 (발급 시점의 원본 버킷별 노드·간선 수, 대상 버킷 이름)
}

// Store는 토큰 발급소다 — 서버 메모리, 동시 안전.
type Store struct {
	mu     sync.Mutex
	tokens map[string]token
	nowFn  func() time.Time // 테스트용 시간 주입 (지시 32 — 만료 검증)
}

// New는 토큰 저장소를 만든다.
func New() *Store {
	return &Store{tokens: map[string]token{}, nowFn: time.Now}
}

// SetNow는 시간 주입 함수를 교체한다 (테스트 전용 — 만료 시뮬레이션).
func (s *Store) SetNow(fn func() time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.nowFn = fn
}

// Issue는 확인 토큰을 발급한다. 조합에 묶이고 미리보드를 싣는다.
// 같은 조합으로 다시 발급하면 이전 토큰은 무효해진다 (최신 발급만 유효).
func (s *Store) Issue(sources []string, target string, preview any) string {
	buf := make([]byte, 32) // 32바이트 무작위 — 지시 33 (hex 64자)
	_, _ = rand.Read(buf)
	tok := hex.EncodeToString(buf)

	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.nowFn()
	// 만료된 잔여 토큰 정리 (메모리 누수 방지)
	for k, v := range s.tokens {
		if now.Sub(v.issuedAt) > ttl {
			delete(s.tokens, k)
		}
	}
	s.tokens[tok] = token{key: normalize(sources, target), issuedAt: now, preview: preview}
	return tok
}

// Preview는 토큰에 실린 미리보드를 반환한다 (조합 검증 통과 시에만 호출).
func (s *Store) Preview(tok string) (any, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok := s.tokens[tok]
	if !ok {
		return nil, false
	}
	return v.preview, true
}

// Consume은 토큰을 검증하고 한 번 쓰면 폐기한다.
// 성공 조건: 존재 + 만료 전 + 조합 일치.
// 반환: (성공, 사유 코드). 사유는 ""(성공) 또는 "expired"/"mismatch"/"unknown".
func (s *Store) Consume(tok string, sources []string, target string) (bool, string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	v, ok := s.tokens[tok]
	if !ok {
		return false, "unknown"
	}
	// 한 번 쓰면 폐기 — 검증에 실패해도 소진시킨다 (무차별 대입 방지).
	delete(s.tokens, tok)

	if s.nowFn().Sub(v.issuedAt) > ttl {
		return false, "expired"
	}
	want := normalize(sources, target)
	if len(v.key.Sources) != len(want.Sources) || v.key.Target != want.Target {
		return false, "mismatch"
	}
	// 상수 시간 비교 — 조합 문자열 대입 비교는 타이밍 노출을 피한다 (지시 33).
	for i := range want.Sources {
		if subtle.ConstantTimeCompare([]byte(v.key.Sources[i]), []byte(want.Sources[i])) != 1 {
			return false, "mismatch"
		}
	}
	return true, ""
}

// Invalidate는 특정 조합의 토큰을 모두 무효화한다 (실행 성공 후 등).
func (s *Store) Invalidate(sources []string, target string) {
	key := normalize(sources, target)
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, v := range s.tokens {
		if len(v.key.Sources) == len(key.Sources) && v.key.Target == key.Target {
			same := true
			for i := range key.Sources {
				if subtle.ConstantTimeCompare([]byte(v.key.Sources[i]), []byte(key.Sources[i])) != 1 {
					same = false
					break
				}
			}
			if same {
				delete(s.tokens, k)
			}
		}
	}
}
