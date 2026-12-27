// Package backupstore는 백업 레코드의 영속화를 담당한다.
// 테이블: backup — DB 스키마 §4
// 규격: API 명세 §4.10 (백업 5종)
// 그래프는 파생물이라 기본 제외 (includes_graph 기본 FALSE).
package backupstore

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
	// ErrNotFound는 백업이 없을 때.
	ErrNotFound = errors.New("backupstore: 백업 없음")
	// ErrStillRunning은 실행 중 백업에 대한 작업 요청 시.
	ErrStillRunning = errors.New("backupstore: 실행 중")
)

// 백업 도메인 모델.
type Backup struct {
	ID           string
	Kind         string
	IncludesGraph bool
	Path         string
	ContentHash  *string
	ByteSize     *int64
	State        string
	ErrorDetail  *string
	CreatedAt    time.Time
	FinishedAt   *time.Time
}

// Store는 PostgreSQL 접근을 캡슐화한다.
type Store struct {
	pool *pgxpool.Pool
}

// New는 연결 풀을 받아 스토어를 만든다.
func New(pool *pgxpool.Pool) *Store {
	return &Store{pool: pool}
}

// List는 백업 목록을 반환한다 (GET /backups).
func (s *Store) List(ctx context.Context) ([]Backup, error) {
	rows, err := s.pool.Query(ctx,
		`SELECT id, kind::text, includes_graph, path, content_hash, byte_size,
		        state::text, error_detail, created_at, finished_at
		 FROM backup
		 ORDER BY created_at DESC`)
	if err != nil {
		return nil, fmt.Errorf("backupstore: 목록 조회 실패: %w", err)
	}
	defer rows.Close()

	var items []Backup
	for rows.Next() {
		var b Backup
		if err := rows.Scan(&b.ID, &b.Kind, &b.IncludesGraph, &b.Path,
			&b.ContentHash, &b.ByteSize, &b.State, &b.ErrorDetail,
			&b.CreatedAt, &b.FinishedAt); err != nil {
			return nil, fmt.Errorf("backupstore: 행 스캔 실패: %w", err)
		}
		items = append(items, b)
	}
	return items, rows.Err()
}

// Get은 단일 백업을 반환한다.
func (s *Store) Get(ctx context.Context, id string) (*Backup, error) {
	var b Backup
	err := s.pool.QueryRow(ctx,
		`SELECT id, kind::text, includes_graph, path, content_hash, byte_size,
		        state::text, error_detail, created_at, finished_at
		 FROM backup WHERE id = $1`,
		id,
	).Scan(&b.ID, &b.Kind, &b.IncludesGraph, &b.Path,
		&b.ContentHash, &b.ByteSize, &b.State, &b.ErrorDetail,
		&b.CreatedAt, &b.FinishedAt)
	if err != nil {
		return nil, ErrNotFound
	}
	return &b, nil
}

// Create는 백업 레코드를 생성한다 (POST /backups).
// 실제 백업 파일 생성은 후속 — 레코드만 queued로 적재.
func (s *Store) Create(ctx context.Context, kind string, includesGraph bool) (*Backup, error) {
	id := "bkp-" + ulid.New()
	path := fmt.Sprintf("backups/%s.dump", id)

	var b Backup
	err := s.pool.QueryRow(ctx,
		`INSERT INTO backup (id, kind, includes_graph, path, state)
		 VALUES ($1, $2, $3, $4, 'queued')
		 RETURNING id, kind::text, includes_graph, path, state::text, created_at`,
		id, kind, includesGraph, path,
	).Scan(&b.ID, &b.Kind, &b.IncludesGraph, &b.Path, &b.State, &b.CreatedAt)
	if err != nil {
		return nil, fmt.Errorf("backupstore: 백업 생성 실패: %w", err)
	}
	return &b, nil
}

// Delete는 백업 레코드를 삭제한다 (DELETE /backups/{backupId}).
// 실행 중 백업은 삭제 거부.
func (s *Store) Delete(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx,
		"DELETE FROM backup WHERE id = $1 AND state NOT IN ('running', 'queued')",
		id)
	if err != nil {
		return fmt.Errorf("backupstore: 삭제 실패: %w", err)
	}
	if tag.RowsAffected() == 0 {
		// 없음 또는 실행 중
		var exists bool
		_ = s.pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM backup WHERE id = $1)", id).Scan(&exists)
		if !exists {
			return ErrNotFound
		}
		return ErrStillRunning
	}
	return nil
}

// MarkFinished는 백업 완료를 기록한다 (후속: 실제 백업 실행기 연동 지점).
func (s *Store) MarkFinished(ctx context.Context, id string) error {
	_, err := s.pool.Exec(ctx,
		`UPDATE backup SET state = 'finished', finished_at = now() WHERE id = $1`,
		id)
	if err != nil {
		return fmt.Errorf("backupstore: 완료 기록 실패: %w", err)
	}
	return nil
}