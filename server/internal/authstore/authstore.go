// Package authstore는 앱 사용자·세션의 영속화를 담당한다.
// 테이블: app_user (행 1개), app_session — DB 스키마 §4
// 보안 원칙: 토큰 원문 저장 금지, 해시만 보관 (R-AUTH-3, 보안 가이드 M-3)
//
// 세션 식별: app_session.id는 세션 토큰 원문의 SHA-256 해시와 별도로
// ULID 접두사 없는 26자 랜덤 식별자를 쓴다. 토큰 대조는 token_hash로 한다.
// — 왜 둘로 나누나: id는 로그·디버깅 상관용, token_hash는 보안 대조용.
//
//	같은 값이면 로그에 해시가 노출돼 토큰 유출 추적이 어려움해진다.
package authstore

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/argon2"
)

// 오류 정의.
var (
	// ErrUserExists는 계정이 이미 존재할 때 반환한다 (POST /auth/setup 409).
	ErrUserExists = errors.New("authstore: 계정이 이미 존재")
	// ErrUserNotFound는 계정이 없을 때 반환한다.
	ErrUserNotFound = errors.New("authstore: 계정 없음")
	// ErrInvalidCredentials는 로그인 실패 시 반환한다 (401).
	ErrInvalidCredentials = errors.New("authstore: 자격 증명 불일치")
)

// 사용자 도메인 모델.
type User struct {
	ID                int
	PasswordHash      string
	DisplayName       string
	PasswordChangedAt time.Time
}

// 세션 도메인 모델.
type Session struct {
	ID        string
	ExpiresAt time.Time
}

// Store는 PostgreSQL 접근을 캡슐화한다.
type Store struct {
	pool *pgxpool.Pool
}

// New는 연결 풀을 받아 스토어를 만든다.
func New(pool *pgxpool.Pool) *Store {
	return &Store{pool: pool}
}

// ── 비밀번호 해시 (확정 D9: argon2id + 과도기 SHA-256 허용) ──────────────

// Argon2id 파라미터 상수 — OWASP 권고 기준.
const (
	argon2Memory     = 64 * 1024 // 64 MiB
	argon2Iterations = 3
	argon2Threads    = 4
	argon2KeyLength  = 32
	argon2SaltLength = 16
)

// HashPassword는 argon2id 해시를 만든다 (확정 D9).
// 반환 형식: $argon2id$v=19$m=65536,t=3,p=4$<salt-hex>$<hash-hex> (PHC 문자열)
func HashPassword(password string) (string, error) {
	salt := make([]byte, argon2SaltLength)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("salt 생성 실패: %w", err)
	}

	hash := argon2.IDKey([]byte(password), salt, argon2Iterations, argon2Memory, argon2Threads, argon2KeyLength)

	return fmt.Sprintf("$argon2id$v=19$m=%d,t=%d,p=%d$%s$%s",
		argon2Memory, argon2Iterations, argon2Threads,
		hex.EncodeToString(salt), hex.EncodeToString(hash)), nil
}

// VerifyPassword는 비밀번호와 저장된 해시를 대조한다.
// argon2id(PHC)와 SHA-256 64자 hex(과도기)를 모두 지원 — DB CHECK와 동일 규칙.
func VerifyPassword(password, storedHash string) bool {
	if strings.HasPrefix(storedHash, "$argon2id$") {
		return verifyArgon2id(password, storedHash)
	}
	// 과도기: SHA-256 64자 hex (D9)
	computed := sha256.Sum256([]byte(password))
	expected, err := hex.DecodeString(storedHash)
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare(computed[:], expected) == 1
}

// verifyArgon2id는 PHC 문자열을 파싱해 대조한다.
// 형식: $argon2id$v=19$m=N,t=P,p=T$salt-hex$hash-hex
func verifyArgon2id(password, phc string) bool {
	parts := strings.Split(phc, "$")
	// parts: ["", "argon2id", "v=19", "m=N,t=P,p=T", salt-hex, hash-hex]
	if len(parts) != 6 {
		return false
	}

	var memory, iterations uint32
	var threads uint8
	n, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &iterations, &threads)
	if n != 3 || err != nil {
		return false
	}

	salt, err := hex.DecodeString(parts[4])
	if err != nil {
		return false
	}
	expected, err := hex.DecodeString(parts[5])
	if err != nil {
		return false
	}

	computed := argon2.IDKey([]byte(password), salt, iterations, memory, threads, uint32(len(expected)))
	return subtle.ConstantTimeCompare(computed, expected) == 1
}

// ── 세션 토큰 ────────────────────────────────────────────────────────────

// GenerateSessionToken은 새 세션 토큰 원문을 만든다 (32바이트 랜덤, hex 64자).
// 원문은 DB에 저장하지 않는다 — 해시만 보관 (R-AUTH-3).
func GenerateSessionToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("세션 토큰 생성 실패: %w", err)
	}
	return hex.EncodeToString(b), nil
}

// GenerateSessionID는 세션 식별자를 만든다 (26자 크록포드, 로그 상관용).
func GenerateSessionID() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("세션 ID 생성 실패: %w", err)
	}
	return hex.EncodeToString(b)[:26], nil
}

// HashSessionToken은 세션 토큰의 SHA-256 해시를 만든다 (64자 hex).
func HashSessionToken(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}

// ── 사용자 저장소 ────────────────────────────────────────────────────────

// CreateUser는 계정을 생성한다. 이미 존재하면 ErrUserExists (POST /auth/setup 409).
func (s *Store) CreateUser(ctx context.Context, passwordHash, displayName string) error {
	// 계정 유무 조회는 HasUser 와 같은 조회다 (지시 125) — 두 곳에 같은 SQL을
	// 두지 않으려고 이쪽도 그 함수를 쓴다. 판단 기준은 행 개수 그대로다.
	exists, err := s.HasUser(ctx)
	if err != nil {
		return err
	}
	if exists {
		return ErrUserExists
	}

	_, err = s.pool.Exec(ctx,
		"INSERT INTO app_user (id, password_hash, display_name) VALUES (1, $1, $2)",
		passwordHash, displayName)
	if err != nil {
		return fmt.Errorf("계정 생성 실패: %w", err)
	}
	return nil
}

// HasUser는 계정이 하나라도 있는지 본다 (지시 125 D-111).
//
// 계정 생성(CreateUser)이 쓰는 것과 같은 조회다 — 행 개수로만 판단하고
// 비밀번호 해시 등 내용물은 읽지 않는다. 세션 조회가 이 값으로
// setupRequired 를 답한다.
func (s *Store) HasUser(ctx context.Context) (bool, error) {
	var count int
	err := s.pool.QueryRow(ctx, "SELECT COUNT(*) FROM app_user").Scan(&count)
	if err != nil {
		return false, fmt.Errorf("계정 확인 실패: %w", err)
	}
	return count > 0, nil
}

// GetUser는 계정을 조회한다. 없으면 ErrUserNotFound.
func (s *Store) GetUser(ctx context.Context) (*User, error) {
	var u User
	err := s.pool.QueryRow(ctx,
		"SELECT id, password_hash, display_name, password_changed_at FROM app_user WHERE id = 1",
	).Scan(&u.ID, &u.PasswordHash, &u.DisplayName, &u.PasswordChangedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrUserNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("계정 조회 실패: %w", err)
	}
	return &u, nil
}

// Login은 비밀번호 대조 후 세션을 생성한다.
// 반환: (세션, 토큰 원문, 오류). 토큰 원문은 쿠키로만 전달되고 저장하지 않는다.
func (s *Store) Login(ctx context.Context, password string, idleTimeout, absoluteTimeout time.Duration) (*Session, string, error) {
	user, err := s.GetUser(ctx)
	if err != nil {
		return nil, "", err
	}
	if !VerifyPassword(password, user.PasswordHash) {
		return nil, "", ErrInvalidCredentials
	}

	token, err := GenerateSessionToken()
	if err != nil {
		return nil, "", err
	}

	sess, err := s.CreateSession(ctx, token, absoluteTimeout)
	if err != nil {
		return nil, "", err
	}
	// 미활동 만료는 검증 시점(ValidateSession)이 설정값으로 판정한다 (지시 111 D-97) —
	// 생성 시점에는 쓸 값이 없다. 인자는 호출자(핸들러)의 시그니처 호환을 위해 남긴다.
	_ = idleTimeout

	return sess, token, nil
}

// CreateSession은 새 세션 행을 생성한다. 토큰 해시만 저장 (R-AUTH-3).
func (s *Store) CreateSession(ctx context.Context, token string, absoluteTimeout time.Duration) (*Session, error) {
	sessionID, err := GenerateSessionID()
	if err != nil {
		return nil, err
	}

	tokenHash := HashSessionToken(token)
	expiresAt := time.Now().Add(absoluteTimeout)

	var sess Session
	err = s.pool.QueryRow(ctx,
		`INSERT INTO app_session (id, token_hash, expires_at)
		 VALUES ($1, $2, $3)
		 RETURNING id, expires_at`,
		sessionID, tokenHash, expiresAt,
	).Scan(&sess.ID, &sess.ExpiresAt)
	if err != nil {
		return nil, fmt.Errorf("세션 생성 실패: %w", err)
	}

	return &sess, nil
}

// ValidateSession은 토큰으로 세션을 검증하고 만료 시각을 갱신한다.
// 실패 시 nil 반환 (401 — 세션 만료 또는 없음).
//
// 만료 판정 (지시 111 D-97, R-AUTH-2): 절대 만료(expires_at)와 미활동 만료
// (last_seen_at 이 설정값 분 이내) 중 먼저 닿는 쪽으로 자른다. 미활동 한도는
// 설정 테이블 sessionTimeoutMinutes 에서 매 검증마다 읽는다 (단일 사용자,
// 설정을 바꾸면 다음 요청부터 적용). 값이 없거나 범위 밖(음수·해석 실패)이면
// 기본 30분으로 본다 — 허용 범위는 설정 핸들러가 검증하는 범위(0 이상)를
// 그대로 쓴다. 절대 만료 24시간은 그대로 둔다.
func (s *Store) ValidateSession(ctx context.Context, token string) *Session {
	tokenHash := HashSessionToken(token)

	idle := s.sessionIdleTimeout(ctx)

	var sess Session
	err := s.pool.QueryRow(ctx,
		`UPDATE app_session
		 SET last_seen_at = now()
		 WHERE token_hash = $1
		   AND expires_at > now()
		   AND last_seen_at > now() - make_interval(mins => $2)
		 RETURNING id, expires_at`,
		tokenHash, idle,
	).Scan(&sess.ID, &sess.ExpiresAt)
	if err != nil {
		return nil // ErrNoRows 포함 — 모두 "유효하지 않음"
	}
	return &sess
}

// sessionIdleTimeout은 미활동 만료 한도(분)를 설정에서 읽는다.
// 없거나 범위 밖이면 기본 30분 (지시 111 D-97 2번).
func (s *Store) sessionIdleTimeout(ctx context.Context) int {
	const fallback = 30

	var value string
	err := s.pool.QueryRow(ctx,
		"SELECT value FROM setting WHERE key = 'sessionTimeoutMinutes'").Scan(&value)
	if err != nil {
		return fallback
	}
	// 허용 범위는 설정 핸들러와 같은 1~1440 (지시 112 D-98 1번):
	// 0 이면 세션이 만들어지자마자 만료되어 잠긴다 — 저장된 0·음수·1441·
	// 숫자가 아니면 기본 30분으로 본다. 상한 1440은 절대 만료(24시간)와 같다.
	minutes, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || minutes < 1 || minutes > 1440 {
		return fallback
	}
	return minutes
}

// DeleteSession은 세션을 삭제한다 (로그아웃).
func (s *Store) DeleteSession(ctx context.Context, token string) error {
	tokenHash := HashSessionToken(token)
	_, err := s.pool.Exec(ctx, "DELETE FROM app_session WHERE token_hash = $1", tokenHash)
	if err != nil {
		return fmt.Errorf("세션 삭제 실패: %w", err)
	}
	return nil
}

// ChangePassword는 비밀번호를 교체하고 타 세션 전부 만료시킨다 (R-AUTH-6).
func (s *Store) ChangePassword(ctx context.Context, passwordHash string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("트랜잭션 시작 실패: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	_, err = tx.Exec(ctx,
		"UPDATE app_user SET password_hash = $1, password_changed_at = now() WHERE id = 1",
		passwordHash)
	if err != nil {
		return fmt.Errorf("비밀번호 교체 실패: %w", err)
	}

	// 타 세션 전부 삭제 (R-AUTH-6) — 현재 세션도 포함해 전체 만료.
	// 현재 세션은 클라이언트가 새 로그인으로 복귀한다 (보안 가이드 M-4).
	_, err = tx.Exec(ctx, "DELETE FROM app_session")
	if err != nil {
		return fmt.Errorf("세션 만료 실패: %w", err)
	}

	return tx.Commit(ctx)
}

// ValidateToken은 세션 토큰을 검증한다.
// 유효하면 세션 ID를, 유효하지 않으면 빈 문자열을 반환한다.
func (s *Store) ValidateToken(ctx context.Context, token string) string {
	sess := s.ValidateSession(ctx, token)
	if sess == nil {
		return ""
	}
	return sess.ID
}
