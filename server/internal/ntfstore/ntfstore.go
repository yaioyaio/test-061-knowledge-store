// Package ntfstore는 알림의 영속화를 담당한다.
// 테이블: notification — DB 스키마 §4
// 규격: API 명세 §4.9 (알림 6종), R-NTF-1~4
// 알림은 파생물 (R-NTF-3) — 유실되면 재구축으로 복원.
package ntfstore

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// 오류 정의.
var (
	// ErrNotFound는 알림이 없을 때.
	ErrNotFound = errors.New("ntfstore: 알림 없음")
)

// Level 상수 — notification_level 열거형과 동일.
// 주의: API 응답은 하이픈(action-required), DB 열거형은 언더스코프(action_required).
// 매핑은 스토어 계층에서 수행한다 (문서 §4.9 R-NTF-2 기준).
const (
	LevelActionRequired = "action-required" // API 표기
	LevelInfo           = "info"

	levelActionRequiredDB = "action_required" // DB 열거형
)

// Notification은 알림 도메인 모델이다.
type Notification struct {
	ID           string
	EventKey     string
	Level        string
	Title        string
	Body         *string
	TargetScreen *string
	TargetParams []byte
	ReadAt       *time.Time
	CreatedAt    time.Time
	ExpiresAt    *time.Time
}

// Store는 PostgreSQL 접근을 캡슐화한다.
type Store struct {
	pool *pgxpool.Pool
}

// New는 연결 풀을 받아 스토어를 만든다.
func New(pool *pgxpool.Pool) *Store {
	return &Store{pool: pool}
}

// List는 알림 목록을 반환한다 (GET /notifications).
// 미읽음 우선, 최신순.
func (s *Store) List(ctx context.Context, limit int) ([]Notification, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}

	rows, err := s.pool.Query(ctx,
		`SELECT id, event_key,
		        REPLACE(level::text, '_', '-') AS level,  -- DB→API 표기 (R-NTF-2)
		        title, body, target_screen,
		        target_params, read_at, created_at, expires_at
		 FROM notification
		 ORDER BY read_at NULLS FIRST, created_at DESC
		 LIMIT $1`,
		limit)
	if err != nil {
		return nil, fmt.Errorf("ntfstore: 목록 조회 실패: %w", err)
	}
	defer rows.Close()

	var items []Notification
	for rows.Next() {
		var n Notification
		if err := rows.Scan(&n.ID, &n.EventKey, &n.Level, &n.Title, &n.Body,
			&n.TargetScreen, &n.TargetParams, &n.ReadAt, &n.CreatedAt, &n.ExpiresAt); err != nil {
			return nil, fmt.Errorf("ntfstore: 행 스캔 실패: %w", err)
		}
		items = append(items, n)
	}
	return items, rows.Err()
}

// UnreadCount는 미읽음 수를 반환한다 (GET /notifications/unread-count, R-NAV-5).
// 지시 26: R-NTF-2에 따라 action-required만 센다 — 완료형(info) 알림은 배지에 포함하지 않는다.
func (s *Store) UnreadCount(ctx context.Context) (int, error) {
	var count int
	err := s.pool.QueryRow(ctx,
		"SELECT COUNT(*) FROM notification WHERE read_at IS NULL AND level = 'action_required'").Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("ntfstore: 미읽음 수 조회 실패: %w", err)
	}
	return count, nil
}

// MarkRead는 읽음 처리한다 (POST /notifications/{id}/read).
func (s *Store) MarkRead(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx,
		"UPDATE notification SET read_at = now() WHERE id = $1 AND read_at IS NULL",
		id)
	if err != nil {
		return fmt.Errorf("ntfstore: 읽음 처리 실패: %w", err)
	}
	if tag.RowsAffected() == 0 {
		// 없거나 이미 읽음 — 없음과 구분하지 않음 (멱등)
		return nil
	}
	return nil
}

// MarkAllRead는 전체 읽음 처리한다 (POST /notifications/read-all).
func (s *Store) MarkAllRead(ctx context.Context) (int, error) {
	tag, err := s.pool.Exec(ctx,
		"UPDATE notification SET read_at = now() WHERE read_at IS NULL")
	if err != nil {
		return 0, fmt.Errorf("ntfstore: 전체 읽음 실패: %w", err)
	}
	return int(tag.RowsAffected()), nil
}

// Publish은 알림을 1건 생성한다. event_key가 중복이면 건너뛴다 (멱등 — 재구축 안전).
// level은 API 표기(action-required) 또는 DB 표기(action_required)를 수용한다.
func (s *Store) Publish(ctx context.Context, eventKey, level, title string, body, targetScreen *string, targetParams []byte, retentionDays int) error {
	id := "ntf-" + ulid.New()

	// API 표기 → DB 표기 매핑
	dbLevel := level
	if level == LevelActionRequired {
		dbLevel = levelActionRequiredDB
	}

	var expiresAt interface{}
	if retentionDays > 0 {
		expiresAt = time.Now().AddDate(0, 0, retentionDays)
	}

	_, err := s.pool.Exec(ctx,
		`INSERT INTO notification (id, event_key, level, title, body, target_screen, target_params, expires_at)
		 VALUES ($1, $2, $3::notification_level, $4, $5, $6, $7, $8)
		 ON CONFLICT (event_key) DO NOTHING`,
		id, eventKey, dbLevel, title, body, targetScreen, targetParams, expiresAt)
	if err != nil {
		return fmt.Errorf("ntfstore: 알림 생성 실패: %w", err)
	}
	return nil
}

// PurgeExpired는 보관 기간 경과분을 정리한다 (DELETE /notifications/purge, R-NTF-4).
// 반환: 삭제된 건수.
func (s *Store) PurgeExpired(ctx context.Context) (int, error) {
	tag, err := s.pool.Exec(ctx,
		"DELETE FROM notification WHERE expires_at IS NOT NULL AND expires_at <= now()")
	if err != nil {
		return 0, fmt.Errorf("ntfstore: 정리 실패: %w", err)
	}
	return int(tag.RowsAffected()), nil
}

// Rebuild는 파생물 재생성이다 (POST /notifications/rebuild, R-NTF-3).
// 현재 구현: 이력 없음 — 재구축 대상 이벤트는 인제스트·백업 완료 알림.
// 파생물 특성이므로 기존 행을 지우고 다시 만드는 것이 안전하다.
// 지시 24 B3·D-6: 재수집 소스가 없으므로 삭제만 수행하고 ErrNotImplemented를 반환한다.
// 핸들러가 501 문제 응답으로 변환한다.
func (s *Store) Rebuild(ctx context.Context) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("ntfstore: 트랜잭션 시작 실패: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// 파생물 재생성: 전체 삭제 후 이벤트 소스에서 재수집.
	// 현재 이벤트 소스(인제스트·백업 완료 로그)가 없어 삭제만 수행.
	// 후속: 이벤트 소스 연동 시 여기에서 재수집.
	if _, err := tx.Exec(ctx, "DELETE FROM notification"); err != nil {
		return fmt.Errorf("ntfstore: 재구축 실패: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("ntfstore: 재구축 실패: %w", err)
	}
	// 지시 24 B3: 재수집이 없으므로 구현되지 않은 기능으로 표시
	return ErrNotImplemented
}

// ErrNotImplemented는 아직 구현되지 않은 기능일 때 반환한다 (지시 24 D-6).
var ErrNotImplemented = errors.New("ntfstore: 구현되지 않은 기능")

// EnsureStoreAlive는 pgx 오류가 커넥션 문제인지 판별한다 (테스트 헬퍼).
func isConnError(err error) bool {
	return err != nil && errors.Is(err, context.Canceled)
}
