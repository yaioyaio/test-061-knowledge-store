// Package backupstore는 백업 레코드의 영속화를 담당한다.
// 테이블: backup — DB 스키마 §4
// 규격: API 명세 §4.10 (백업 5종)
// 그래프는 파생물이라 기본 제외 (includes_graph 기본 FALSE).
package backupstore

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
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
	// log는 경고 로그 (지시 122 D-108 결정 3) — 해시 없는 이전 백업을 복원할 때
	// 한 줄 남긴다. nil이면 남기지 않는다 (테스트가 로그를 세지 않는 경우).
	log *logging.Logger
}

// SetLogger는 경고 로그용 로거를 주입한다 (지시 122 D-108).
// 조립이 한 번 부른다 — 복원이 해시 없는 이전 백업을 만나면 남기는 한 줄이 여기로 간다.
func (s *Store) SetLogger(l *logging.Logger) {
	s.log = l
}

// manifestPath는 백업 폴더 안 매니페스트 경로다.
func (s *Store) manifestPath(id string) string {
	return filepath.Join(s.backupDir(id), "manifest.json")
}

// manifestSHA256은 매니페스트 파일 바이트의 SHA-256을 16진수로 돌려준다.
// 매니페스트가 파일별 해시를 담으므로 이 값 하나가 백업 전체를 묶는다
// (지시 122 D-108 결정 1). 파일이 없으면 빈 문자열과 false.
func manifestSHA256(path string) (string, bool) {
	data, err := os.ReadFile(path)
	if err != nil {
		return "", false
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:]), true
}

// hashesEqual은 두 해시 문자열을 상수 시간으로 비교한다 (지시 122 D-108 결정 2).
// 길이가 다르면 곧장 false — 해시 길이는 비밀이 아니다.
func hashesEqual(a, b string) bool {
	if len(a) != len(b) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

// derefHash는 해시 포인터를 문자열로 — NULL 이면 빈 문자열.
func derefHash(h *string) string {
	if h == nil {
		return ""
	}
	return *h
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

// PathSize는 백업 경로의 크기를 바이트로 되돌린다 (지시 213 — GET /backups 의 sizeBytes).
//
// 백업은 폴더다 (backupstore.go 의 path 가 "backups/<id>/", restore.go 의
// MkdirAll 로 생성). 폴더면 안의 일반 파일 크기를 합치고, 파일이면 그 크기다.
// 잴 수 없으면 (nil, false) — 호출자는 null 로 싣고 요청은 실패시키지 않는다.
// 경로는 백업 뿌리(Scope.backupRoot) 밖을 가리키면 재지 않고 (nil, false) 로
// 둔다 (underRoot — restore.go 의 경로 안전 검사와 같은 기준). 심볼릭 링크는
// 따라가지 않는다 (복원과 같은 규칙 — restore.go 머리말 주석).
func (s *Store) PathSize(backupPath string) (int64, bool) {
	if backupPath == "" {
		return 0, false
	}
	root := s.backupRoot
	if root == "" {
		root = "backups"
	}
	ok, err := underRoot(backupPath, root)
	if err != nil || !ok {
		return 0, false
	}
	info, err := os.Stat(backupPath)
	if err != nil {
		return 0, false
	}
	if !info.IsDir() {
		return info.Size(), true
	}
	var total int64
	werr := filepath.WalkDir(backupPath, func(_ string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		// 일반 파일만 — 심볼릭 링크 등은 건너뛴다 (복원과 같은 규칙).
		if !d.Type().IsRegular() {
			return nil
		}
		inf, err := d.Info()
		if err != nil {
			return err
		}
		total += inf.Size()
		return nil
	})
	if werr != nil {
		return 0, false
	}
	return total, true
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
	return s.CreateWithKey(ctx, kind, includesGraph, "")
}

// CreateWithKey는 멱등 키와 함께 백업 행을 만든다 (지시 98 D-84, 명세 2.5절).
//
// 키가 빈 문자열이면 열에 NULL 이 들어간다 — 헤더 없는 요청은 기존 동작과 같다.
// 키가 있고 그 키가 이미 있으면 ErrIdempotencyKeyTaken 과 그 기존 백업을
// 돌려준다. 유니크 인덱스가 동시 요청의 경쟁을 DB 에서 막으므로 두 요청이
// 동시에 들어와도 한 행만 남고, 진 한쪽은 이 분기를 탄다 (500 을 내지 않는다).
//
// 백업 파일은 여기서 만들지 않는다 — 실행은 호출자(핸들러)의 몫이다. 재전송이면
// 핸들러가 실행도 건너뛰므로 두 번째 파일이 남지 않는다.
func (s *Store) CreateWithKey(ctx context.Context, kind string, includesGraph bool, idemKey string) (*Backup, error) {
	id := "bkp-" + ulid.New()
	path := fmt.Sprintf("backups/%s/", id)

	var key *string
	if idemKey != "" {
		key = &idemKey
	}

	var b Backup
	err := s.pool.QueryRow(ctx,
		`INSERT INTO backup (id, kind, includes_graph, path, state, idempotency_key)
		 VALUES ($1, $2, $3, $4, 'queued', $5)
		 RETURNING id, kind::text, includes_graph, path, state::text, created_at`,
		id, kind, includesGraph, path, key,
	).Scan(&b.ID, &b.Kind, &b.IncludesGraph, &b.Path, &b.State, &b.CreatedAt)
	if err != nil {
		// 지시 98 D-84: 유니크 위반이면 기존 행을 읽어 돌려준다.
		if idemKey != "" && isUniqueViolation(err) {
			if existing, ferr := s.FindByKey(ctx, idemKey); ferr == nil {
				return existing, ErrIdempotencyKeyTaken
			}
		}
		return nil, fmt.Errorf("backupstore: 백업 생성 실패: %w", err)
	}
	return &b, nil
}

// ErrIdempotencyKeyTaken은 그 키가 이미 다른 백업에 쓰여 있을 때다.
// 호출자는 기존 백업을 돌려주거나 409 로 보낸다 (명세 2.5절).
var ErrIdempotencyKeyTaken = errors.New("멱등 키가 이미 쓰임")

// FindByKey는 멱등 키에 걸린 백업을 돌려준다 (지시 98 D-84).
func (s *Store) FindByKey(ctx context.Context, idemKey string) (*Backup, error) {
	if idemKey == "" {
		return nil, fmt.Errorf("backupstore: 빈 키는 찾을 수 없음")
	}
	var b Backup
	err := s.pool.QueryRow(ctx,
		`SELECT id, kind::text, includes_graph, path, state::text, created_at
		 FROM backup WHERE idempotency_key = $1`, idemKey).
		Scan(&b.ID, &b.Kind, &b.IncludesGraph, &b.Path, &b.State, &b.CreatedAt)
	if err != nil {
		return nil, fmt.Errorf("backupstore: 멱등 키 조회 실패: %w", err)
	}
	return &b, nil
}

// isUniqueViolation은 유니크 제약·인덱스 위반인지 본다.
//
// 코드로 본다(23505). 오류 문장은 서버 버전마다 달라질 수 있어 그쪽에 기대지
// 않는다 — 위반 여부만 알면 충분하다.
func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return pgErr.Code == "23505"
	}
	return false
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
//
// 지시 122 D-108 결정 1: 성공과 같은 UPDATE 문에서 매니페스트의 SHA-256 을 함께 쓴다.
// 이 경로는 백업을 실행하지 않고 상태만 바꿀 수 있으므로 매니페스트가 없을 수 있다.
// 매니페스트가 없으면 해시를 쓸 수 없고(빈 값 유지), 그 백업은 복원할 수 없다 —
// 복원은 매니페스트를 읽고 없으면 ErrManifestMissing 으로 거부한다 (지시 122 확인).
func (s *Store) MarkFinished(ctx context.Context, id string) error {
	hash, ok := manifestSHA256(s.manifestPath(id))
	if !ok {
		// 매니페스트 없는 성공 — 해시 없는 틈을 조용히 만들지 않고 남긴다.
		if s.log != nil {
			s.log.Warn("백업 성공but 매니페스트 없음 — 해시 미기록, 이 백업은 복원할 수 없다")
		}
		_, err := s.pool.Exec(ctx,
			`UPDATE backup SET state = 'succeeded', finished_at = now() WHERE id = $1`,
			id)
		if err != nil {
			return fmt.Errorf("backupstore: 완료 기록 실패: %w", err)
		}
		return nil
	}
	if _, err := s.pool.Exec(ctx,
		`UPDATE backup SET state = 'succeeded', finished_at = now(), content_hash = $2 WHERE id = $1`,
		id, hash); err != nil {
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
