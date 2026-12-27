// Package ulid는 ULID(universally unique lexicographically sortable identifier) 생성·검증을 담당한다.
// 규격: API 명세 §2.2 — 26자 Crockford base32, 48비트 타임스탬프(밀리초) + 80비트 랜덤.
// 외부 의존성 없이 표준 라이브러리만 사용한다 (의존성 최소화 원칙).
package ulid

import (
	"crypto/rand"
	"errors"
	"io"
	"math/big"
	"strings"
	"time"
)

// 크록포드 base32 알파벳 — I, L, O, U 제외 (모호 문자 방지).
const crockfordAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

// 크록포드 디코딩 테이블 — 잘못된 문자는 -1.
var crockfordDecode [256]int8

func init() {
	for i := range crockfordDecode {
		crockfordDecode[i] = -1
	}
	for i, c := range crockfordAlphabet {
		crockfordDecode[c] = int8(i)
	}
}

// ULID는 26자 문자열이다.
const Length = 26

// ErrInvalidFormat은 형식이 맞지 않을 때 반환한다.
var ErrInvalidFormat = errors.New("ulid: 잘못된 형식")

// New은 현재 시각 기반 ULID를 생성한다.
// 같은 밀리초 안에서도 랜덤 80비트가 달라 정렬 순서가 시간순을 보존한다.
func New() string {
	return NewWithTime(time.Now())
}

// NewWithTime은 지정 시각으로 ULID를 생성한다. 테스트 결정성을 위해 사용한다.
func NewWithTime(t time.Time) string {
	var raw [16]byte
	ms := uint64(t.UnixMilli())
	raw[0] = byte(ms >> 40)
	raw[1] = byte(ms >> 32)
	raw[2] = byte(ms >> 24)
	raw[3] = byte(ms >> 16)
	raw[4] = byte(ms >> 8)
	raw[5] = byte(ms)
	if _, err := io.ReadFull(rand.Reader, raw[6:]); err != nil {
		panic("ulid: 랜덤 생성 실패: " + err.Error())
	}
	return encode(raw)
}

// Parse은 ULID 문자열을 검증하고 대문자 정규화해 반환한다.
// 실패 시 ErrInvalidFormat을 감싼 오류를 반환한다.
func Parse(s string) (string, error) {
	if len(s) != Length {
		return "", ErrInvalidFormat
	}
	upper := strings.ToUpper(s)
	for i := 0; i < len(upper); i++ {
		if crockfordDecode[upper[i]] < 0 {
			return "", ErrInvalidFormat
		}
	}
	return upper, nil
}

// Prefix는 리소스별 접두사 붙인 식별자를 만든다 (API 명세 §2.2 표).
// 예: Prefix("bkt", New()) → "bkt-01J8..."
func Prefix(prefix, id string) string {
	return prefix + "-" + id
}

// encode는 128비트를 26자 크록포드 base32로 인코딩한다.
// ULID 표준: 최상위 비트가 첫 문자. 26자 × 5비트 = 130비트이므로 최상위 2비트는 0.
// 방법: value를 130비트 공간으로 왼쪽 시프트하고, 최상위 5비트부터 차례로 추출.
func encode(raw [16]byte) string {
	value := new(big.Int).SetBytes(raw[:])
	shifted := new(big.Int).Lsh(value, 2) // 130비트 공간
	out := make([]byte, Length)
	modulus := big.NewInt(32) // 2^5
	for i := 0; i < Length; i++ {
		shift := uint(130 - 5*(i+1))
		tmp := new(big.Int).Rsh(shifted, shift)
		out[i] = crockfordAlphabet[tmp.Mod(tmp, modulus).Int64()]
	}
	return string(out)
}
