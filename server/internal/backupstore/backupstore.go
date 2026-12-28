// Package backupstore는 백업 레코드의 영속화를 담당한다.
// 테이블: backup — DB 스키마 §4
// 규격: API 명세 §4.10 (백업 5종)
// 그래프는 파생물이라 기본 제외 (includes_graph 기본 FALSE).
package backupstore

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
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
	ID            string
	Kind          string
	IncludesGraph bool
	Path          string
	ContentHash   *string
	ByteSize      *int64
	State         string
	ErrorDetail   *string
	CreatedAt     time.Time
	FinishedAt    *time.Time
}

// Store는 백업 스토어다.
type Store struct {
	pool *pgxpool.Pool
	// copyFn는 복원 시 파일 복사 함수 (지시 30 — 테스트 주입용). nil이면 실제 복사.
	copyFn func(src, dst string) (int64, string, error)
	// backupRoot는 백업 폴더 루트 (지시 37 Z1). 빈 값이면 "backups" (운영 기본).
	// 테스트는 t.TempDir()로 교체해 실제 작업 폴더 쓰기를 막는다.
	backupRoot string
}

// New는 연결 풀을 받아 스토어를 만든다.
func New(pool *pgxpool.Pool) *Store {
	return &Store{pool: pool}
}

// SetBackupRoot는 백업 폴더 루트를 교체한다 (지시 37 Z1 — 테스트 주입용).
// 빈 값은 무시된다(운영 기본 "backups" 유지).
func (s *Store) SetBackupRoot(root string) {
	if root != "" {
		s.backupRoot = root
	}
}

// backupDir은 백업 ID의 폴더 경로를 반환한다.
func (s *Store) backupDir(id string) string {
	root := s.backupRoot
	if root == "" {
		root = "backups"
	}
	return filepath.Join(root, id)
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
// 레코드는 queued 상태로 생성되고, 실제 백업은 별도 실행기(Execute)가 처리.
func (s *Store) Create(ctx context.Context, kind string, includesGraph bool) (*Backup, error) {
	id := "bkp-" + ulid.New()
	path := fmt.Sprintf("backups/%s/", id)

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
// 실행 중 백업은 삭제 거부. 지시 18-8: 삭제 성공 시 파일도 제거.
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

	// 지시 18-8: 백업 폴더 삭제 (경로 정규화 확인 — 루트 밖을 가리키면 지우지 않음)
	backupDirPath := s.backupDir(id)
	if !strings.Contains(backupDirPath, "..") {
		_ = os.RemoveAll(backupDirPath)
	}

	return nil
}

// MarkFinished는 백업 완료를 기록한다 (실제 백업 실행기 결과 기록 지점).
func (s *Store) MarkFinished(ctx context.Context, id string) error {
	_, err := s.pool.Exec(ctx,
		`UPDATE backup SET state = 'succeeded', finished_at = now() WHERE id = $1`,
		id)
	if err != nil {
		return fmt.Errorf("backupstore: 완료 기록 실패: %w", err)
	}
	return nil
}

// Execute는 백업을 실제로 실행한다 — 스토어 파일을 backups/{id}/ 아래 복사.
// 그래프 포함백업(includes_graph)만 스토어 파일을 복사하고, 아니면 빈 백업으로 마무리한다.
// 복사: relate clone (원본은 읽기만 — 스토어 무변경).
// 상태 전이: 시작 시 running, 성공 시 succeeded + byte_size, 실패 시 failed + error_detail.
// 반환: 복사된 바이트 수.
func (s *Store) Execute(ctx context.Context, id string, includesGraph bool, storesDir string) (int64, error) {
	// 시작: running
	if _, err := s.pool.Exec(ctx,
		`UPDATE backup SET state = 'running' WHERE id = $1`, id); err != nil {
		return 0, fmt.Errorf("backupstore: 상태 갱신 실패 (running): %w", err)
	}

	if !includesGraph {
		// 지시 24 B5·D-6: 그래프 제외 백업은 실제로 파일을 쓰지 않으므로
		// 0바이트 성공(succeeded)이 아니라 실패(failed)로 표시한다.
		// 실제 구현은 후속 — 핸들러가 오류 응답으로 변환한다.
		s.markFailed(ctx, id, fmt.Errorf("backupstore: 그래프 제외 백업은 아직 구현되지 않았습니다"))
		return 0, fmt.Errorf("backupstore: 그래프 제외 백업은 아직 구현되지 않았습니다")
	}

	backupDir := s.backupDir(id)
	if err := os.MkdirAll(backupDir, 0o755); err != nil {
		s.markFailed(ctx, id, err)
		return 0, fmt.Errorf("backupstore: 백업 디렉토리 생성 실패: %w", err)
	}

	// 활성 버킷의 스토어 파일을 모두 복사
	rows, err := s.pool.Query(ctx,
		"SELECT id FROM bucket WHERE state = 'active' ORDER BY sort_order")
	if err != nil {
		s.markFailed(ctx, id, err)
		return 0, fmt.Errorf("backupstore: 버킷 목록 조회 실패: %w", err)
	}
	bucketIDs := []string{}
	for rows.Next() {
		var bkt string
		if err := rows.Scan(&bkt); err != nil {
			rows.Close()
			s.markFailed(ctx, id, err)
			return 0, fmt.Errorf("backupstore: 행 스캔 실패: %w", err)
		}
		bucketIDs = append(bucketIDs, bkt)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		s.markFailed(ctx, id, err)
		return 0, fmt.Errorf("backupstore: 버킷 목록 순회 실패: %w", err)
	}

	var total int64
	for _, bkt := range bucketIDs {
		src := filepath.Join(storesDir, bkt+".rl")
		if _, err := os.Stat(src); err != nil {
			continue // 스토어 없는 버킷은 건너뜀
		}
		dest := filepath.Join(backupDir, bkt+".rl")
		if err := cloneStore(ctx, src, dest); err != nil {
			s.markFailed(ctx, id, err)
			return total, fmt.Errorf("backupstore: 스토어 복사 실패 (%s): %w", bkt, err)
		}
		if info, err := os.Stat(dest); err == nil {
			total += info.Size()
		}
	}

	// 성공: 상태와 크기 기록
	_, err = s.pool.Exec(ctx,
		`UPDATE backup SET state = 'succeeded', finished_at = now(), byte_size = $2
		 WHERE id = $1`, id, total)
	if err != nil {
		return total, fmt.Errorf("backupstore: 완료 기록 실패: %w", err)
	}
	return total, nil
}

// markFailed는 백업 실패를 기록한다.
func (s *Store) markFailed(ctx context.Context, id string, cause error) {
	_, _ = s.pool.Exec(ctx,
		`UPDATE backup SET state = 'failed', finished_at = now(), error_detail = $2 WHERE id = $1`,
		id, truncate(cause.Error(), 200))
}

// cloneStore는 relate clone으로 스토어를 복사한다 — 원본은 읽기만.
func cloneStore(ctx context.Context, src, dest string) error {
	cmd := exec.CommandContext(ctx, "relate", "clone", src, dest)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("relate clone: %w: %s", err, truncate(stderr.String(), 200))
	}
	return nil
}

// truncate는 문자열을 최대 길이로 자른다.
func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max] + "…"
}
