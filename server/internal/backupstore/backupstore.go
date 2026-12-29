// Package backupstore는 백업 레코드의 영속화를 담당한다.
// 테이블: backup — DB 스키마 §4
// 규격: API 명세 §4.10 (백업 5종)
// 그래프는 파생물이라 기본 제외 (includes_graph 기본 FALSE).
package backupstore

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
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
	items, _, _, err := s.ListPaged(ctx, 0, "")
	return items, err
}

// ListPaged는 커서를 함께 받아 한 쪽을 돌려준다.
//
// 쪽 나누기는 커서 기반이다 (명세 2.3절, 지시 96 D-82). 정렬 순서는 예전과
// 같게 유지하고(created_at DESC), 정렬 키가 유일하지 않으므로 식별자를 결정
// 키로 덧붙인다.
//
// limit이 0이면 기본값(50)을 쓴다 — 호출자가 건수를 정하지 않는 경로다.
func (s *Store) ListPaged(ctx context.Context, limit int, cursor string) ([]Backup, string, bool, error) {
	if limit <= 0 {
		limit = pagination.DefaultLimit
	}
	keys := []pagination.Key{
		{Column: "created_at", Desc: true, Cast: "timestamptz"},
		{Column: "id"},
	}
	page, err := pagination.ParseCursorWithLimit(cursor, limit, keys)
	if err != nil {
		return nil, "", false, err
	}

	where, whereArgs := page.Where()
	rows, err := s.pool.Query(ctx,
		`SELECT id, kind::text, includes_graph, path, content_hash, byte_size,
		        state::text, error_detail, created_at, finished_at
		 FROM backup WHERE true`+where+`
		 ORDER BY `+page.OrderSQL()+`
		 LIMIT $`+strconv.Itoa(len(whereArgs)+1),
		append(append([]any{}, whereArgs...), page.FetchLimit())...)
	if err != nil {
		return nil, "", false, fmt.Errorf("backupstore: 목록 조회 실패: %w", err)
	}
	defer rows.Close()

	var items []Backup
	for rows.Next() {
		var b Backup
		if err := rows.Scan(&b.ID, &b.Kind, &b.IncludesGraph, &b.Path,
			&b.ContentHash, &b.ByteSize, &b.State, &b.ErrorDetail,
			&b.CreatedAt, &b.FinishedAt); err != nil {
			return nil, "", false, fmt.Errorf("backupstore: 행 스캔 실패: %w", err)
		}
		items = append(items, b)
	}
	if err := rows.Err(); err != nil {
		return nil, "", false, fmt.Errorf("backupstore: 행 반복 실패: %w", err)
	}

	hasMore := page.HasMore(len(items))

	// 초과분은 버린다 — 정한 건수만 돌려준다.
	if len(items) > page.Limit() {
		items = items[:page.Limit()]
	}

	// 커서는 이 쪽의 마지막 행(자른 뒤의 마지막)으로 만든다.
	// 초과분 행을 쓰면 그 행이 다음 쪽에서 빠진다.
	next := ""
	if hasMore && len(items) > 0 {
		next = pagination.CursorOf(keys,
			[]string{items[len(items)-1].CreatedAt.UTC().Format(time.RFC3339Nano),
				items[len(items)-1].ID},
			[]bool{false, false})
	}
	return items, next, hasMore, nil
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

// markFailed는 백업 실패를 기록한다.
func (s *Store) markFailed(ctx context.Context, id string, cause error) {
	_, _ = s.pool.Exec(ctx,
		`UPDATE backup SET state = 'failed', finished_at = now(), error_detail = $2 WHERE id = $1`,
		id, truncate(cause.Error(), 200))
}

// truncate는 문자열을 최대 길이로 자른다.
func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max] + "…"
}
