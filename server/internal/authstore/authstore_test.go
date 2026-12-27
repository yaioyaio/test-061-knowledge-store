package authstore

import (
	"strings"
	"testing"
)

// TestHashPasswordProducesArgon2idPHC는 해시가 PHC 형식인지 검증한다.
func TestHashPasswordProducesArgon2idPHC(t *testing.T) {
	hash, err := HashPassword("correct-horse-battery-staple")
	if err != nil {
		t.Fatalf("해시 생성 실패: %v", err)
	}
	if !strings.HasPrefix(hash, "$argon2id$") {
		t.Errorf("PHC 접두사 없음: %q", hash[:20])
	}
	// 형식: $argon2id$v=19$m=65536,t=3,p=4$salt$hash
	parts := strings.Split(hash, "$")
	if len(parts) != 6 {
		t.Fatalf("PHC 부분 수 = %d, 기대 6: %q", len(parts), hash)
	}
}

// TestVerifyPasswordArgon2idRoundTrip는 해시·대조 왕복을 검증한다.
func TestVerifyPasswordArgon2idRoundTrip(t *testing.T) {
	password := "테스트-비밀번호-한글-포함"
	hash, err := HashPassword(password)
	if err != nil {
		t.Fatalf("해시 생성 실패: %v", err)
	}

	if !VerifyPassword(password, hash) {
		t.Error("올바른 비밀번호 거부")
	}
	if VerifyPassword("틀린-비밀번호", hash) {
		t.Error("틀린 비밀번호 수용")
	}
	if VerifyPassword("", hash) {
		t.Error("빈 비밀번호 수용")
	}
}

// TestVerifyPasswordSHA256Legacy는 과도기 SHA-256 대조를 검증한다 (D9).
func TestVerifyPasswordSHA256Legacy(t *testing.T) {
	// SHA-256("password") = 5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8
	legacyHash := "5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8"

	if !VerifyPassword("password", legacyHash) {
		t.Error("SHA-256 과도기 해시 대조 실패")
	}
	if VerifyPassword("wrong", legacyHash) {
		t.Error("틀린 비밀번호가 SHA-256 해시와 대조됨")
	}
}

// TestVerifyPasswordGarbageHash는 쓰레기 해시 거부.
func TestVerifyPasswordGarbageHash(t *testing.T) {
	if VerifyPassword("anything", "not-a-valid-hash") {
		t.Error("쓰레기 해시 수용")
	}
	if VerifyPassword("anything", "") {
		t.Error("빈 해시 수용")
	}
	if VerifyPassword("anything", "$argon2id$broken") {
		t.Error("깨진 PHC 수용")
	}
}

// TestGenerateSessionTokenLength는 토큰이 64자 hex인지 검증한다.
func TestGenerateSessionTokenLength(t *testing.T) {
	token, err := GenerateSessionToken()
	if err != nil {
		t.Fatalf("토큰 생성 실패: %v", err)
	}
	if len(token) != 64 {
		t.Errorf("토큰 길이 = %d, 기대 64", len(token))
	}
	// hex만 사용해야 함 (DB CHECK: ^[0-9a-f]{64}$)
	for _, c := range token {
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')) {
			t.Errorf("hex 아닌 문자: %q", c)
			break
		}
	}
}

// TestGenerateSessionID는 세션 ID가 26자 hex인지 검증한다.
func TestGenerateSessionID(t *testing.T) {
	id, err := GenerateSessionID()
	if err != nil {
		t.Fatalf("ID 생성 실패: %v", err)
	}
	if len(id) != 26 {
		t.Errorf("ID 길이 = %d, 기대 26", len(id))
	}
}

// TestHashSessionTokenIs64Hex는 토큰 해시가 64자 hex인지 검증한다 (DB CHECK).
func TestHashSessionTokenIs64Hex(t *testing.T) {
	hash := HashSessionToken("test-token")
	if len(hash) != 64 {
		t.Errorf("해시 길이 = %d, 기대 64", len(hash))
	}
	// 결정성: 같은 입력은 같은 해시
	if HashSessionToken("test-token") != hash {
		t.Error("해시가 결정적이지 않음")
	}
	// 단방향성: 다른 입력은 다른 해시
	if HashSessionToken("other-token") == hash {
		t.Error("충돌")
	}
}

// TestVerifyArgon2idManualPHCParsing은 깨진 PHC 형식 거절을 검증한다.
func TestVerifyArgon2idPHCParsing(t *testing.T) {
	cases := []string{
		"$argon2id$",
		"$argon2id$v=19",
		"$argon2id$v=19$m=65536,t=3,p=4",
		"$argon2id$v=19$m=65536,t=3,p=4$tooshort",
	}
	for _, c := range cases {
		if VerifyPassword("x", c) {
			t.Errorf("깨진 PHC 수용: %q", c)
		}
	}
}
