// Package idempotency — 멱등 키 공용 도우미 (명세 2.5절, 지시 98 D-84).
//
// 명세: "POST 로 잡을 생성하는 인제스트·마이그레이션·백업 API 는
// Idempotency-Key 헤더를 선택 지원한다. 같은 키로 재전송하면 새 잡을 만들지
// 않고 기존 잡을 반환한다."
//
// 종이에만 있던 약속이었다 — 명세는 쓰여 있었지만 Go 코드와 오픈API에 그
// 헤더가 없었다. 이 패키지가 헤더를 읽고 규칙을 한 곳에 모은다. 다섯 핸들러가
// 이것만 쓴다(각자 검증을 다시 쓰지 않게).
//
// 헤더 규칙 (명세 2.5절):
//   - 없으면 빈 문자열과 참 — 호출자는 헤더가 없는 요청과 같은 동작을 한다.
//   - 있으면 길이 1~128. 글자는 영문 대소문자·숫자·밑줄·하이픈·마침표·쌍점만.
//     어기면 오류 — 호출자는 400(validation-failed)으로 보낸다.
//
// 저장: 새 테이블을 만들지 않는다. 잡 행을 만드는 세 테이블
// (ingest_job·backup·migration)의 nullable 열에 담고, 테이블마다
// 'idempotency_key IS NOT NULL' 조건의 부분 유니크 인덱스를 둔다.
// NULL 은 서로 겹치지 않으므로 키 없는 요청은 얼마든 오갈 수 있고, 키가 있는
// 것만 테이블 안에서 하나다. 동시 요청의 경쟁은 그 유니크 인덱스가 DB 에서
// 막는다 — 앱에서 먼저 확인하고 넣는만으로는 두 요청이 다 통과한다.
//
// 만료는 없다 — 한 번 쓴 키는 계속 같은 잡을 가리킨다 (명세 2.5절에 적었다).
// 본문 내용이 같은지는 비교하지 않는다 — 대상(버킷·종류·방향)만 본다.
package idempotency

import (
	"errors"
	"net/http"
)

// HeaderName은 헤더 이름이다. 명세 2.5절의 표기와 같다.
const HeaderName = "Idempotency-Key"

const (
	// MaxKeyLength는 키의 최대 길이다 (명세 2.5절).
	MaxKeyLength = 128
	// MinKeyLength는 키의 최소 길이다 — 빈 값은 주지 않은 것과 같은 뜻이므로
	// 거부한다(빈 문자열 키를 저장하면 모든 빈 요청이 한 잡을 공유한다).
	MinKeyLength = 1
)

var (
	// ErrBadKey는 키 길이나 글자가 규칙을 어길 때다.
	ErrBadKey = errors.New("Idempotency-Key 가 규칙을 어김 (길이 1~128, 영문·숫자·밑줄·하이픈·마침표·쌍점)")
	// ErrConflict는 같은 키인데 대상이 다를 때다 (명세 2.5절) — 호출자는 409로 보낸다.
	ErrConflict = errors.New("Idempotency-Key 가 다른 대상에 이미 쓰임")
)

// FromRequest는 요청에서 키를 뽑아 검증한 결과를 돌려준다.
//
// 헤더가 없으면 ("", true)다 — 호출자는 그냥 진행한다. 키가 있으면
// (키, true)이고, 규칙을 어기면 ("", false)다. 오류 본문을 싣지 않는 이유:
// 이 값은 로그에도 갈 수 있고, 키 값 자체는 식별 정보이므로 싣지 않는 편이
// 안전하다. 호출자가 detail 을 채운다.
func FromRequest(r *http.Request) (string, bool) {
	key := r.Header.Get(HeaderName)
	if key == "" {
		// 주지 않은 것과 빈 값을 같은 뜻으로 본다 — 빈 값은 저장하지 않는다.
		return "", true
	}
	if !Valid(key) {
		return "", false
	}
	return key, true
}

// Valid는 키가 규칙에 맞는지 본다 (명세 2.5절).
//
// 글자 setC는 데이터가 아니라 검사 기준이다 — 여기서 허용하는 것만 열에
// 들어가고, 열은 VARCHAR(128) 이라 그 이상은 저장되지 않는다.
func Valid(key string) bool {
	if len(key) < MinKeyLength || len(key) > MaxKeyLength {
		return false
	}
	for i := 0; i < len(key); i++ {
		if !allowed(key[i]) {
			return false
		}
	}
	return true
}

// allowed는 한 글자가 허용 문자인지 본다.
//
// 바이트 단위로 본다 — 멀티바이트 글자(한글 등)는 각 바이트가 0x80 이상이므로
// 여기서 걸러진다. 명세는 영문·숫자와 다섯 기호만 허용하므로 의도대로다.
func allowed(b byte) bool {
	switch {
	case b >= 'a' && b <= 'z':
		return true
	case b >= 'A' && b <= 'Z':
		return true
	case b >= '0' && b <= '9':
		return true
	case b == '_' || b == '-' || b == '.' || b == ':':
		return true
	default:
		return false
	}
}

// SameTarget은 기존 행의 대상과 요청의 대상이 같은지 본다 (명세 2.5절).
//
// 다르면 호출자가 409(idempotency-key-conflict)로 보낸다. 비교하는 것은
// 대상뿐이다 — 본문 내용(파일·본문·옵션)은 비교하지 않는다. 이 한계를 명세
// 2.5절에 적었다.
//
// 대상은 열 이름 없는 문자열 목록으로 받는다 — 테이블마다 대상 열이 다르고
// (인제스트는 버킷·종류, 마이그레이션은 방향) 이 패키지는 그 차이를 모른다.
// 호출자가 같은 순서로 넘기고 같은 순서로 비교한다.
func SameTarget(existing, requested []string) bool {
	if len(existing) != len(requested) {
		return false
	}
	for i := range existing {
		if existing[i] != requested[i] {
			return false
		}
	}
	return true
}
