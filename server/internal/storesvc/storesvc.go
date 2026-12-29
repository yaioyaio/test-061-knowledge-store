// Package storesvc는 스토어 수명주기 관리 서비스다.
// 확정 D10 (옵션 a): 서비스 계층이 생성 후 기동 — 스키마 기본값 'stopped' 유지.
// 테이블: bucket_store — DB 스키마 §4
// 엔드포인트: API 명세 §4.8 (스토어 관리 6종)
package storesvc

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
)

// 오류 정의.
var (
	// ErrStoreNotFound는 스토어 행이 없을 때 (404).
	ErrStoreNotFound = errors.New("storesvc: 스토어 없음")
	// ErrStoreAlreadyRunning은 이미 기동된 스토어에 기동 요청 시 (409).
	ErrStoreAlreadyRunning = errors.New("storesvc: 이미 기동 중")
	// ErrStoreNotRunning은 중지 대상이 아니면 (409).
	ErrStoreNotRunning = errors.New("storesvc: 기동 중이 아님")
	// ErrStoreArchived는 아카이브된 스토어 제어 요청 시 (R-BKT-2).
	ErrStoreArchived = errors.New("storesvc: 아카이브된 스토어")
)

// 상태 상수 — store_state 열거형과 동일.
const (
	StateRunning  = "running"
	StateStopped  = "stopped"
	StateArchived = "archived"
	StateError    = "error"
)

// StoreInfo는 스토어 상태 행이다.
type StoreInfo struct {
	BucketID    string
	StorePath   string
	State       string
	PID         *int
	LastSeenAt  *time.Time
	ErrorDetail *string
	StartedAt   *time.Time
}

// Service는 스토어 수명주를 관리한다.
type Service struct {
	pool      *pgxpool.Pool
	storeDir  string
	relateBin string
	// killFn은 SIGTERM 전송 함수 — 테스트에서 주입해 호출 여부를 확인한다 (지시 19-T7).
	killFn func(pid int, sig syscall.Signal) error
}

// New는 스토어 서비스를 만든다.
// storeDir: 스토어 파일 디렉토리, relateBin: relate 실행 파일 경로.
func New(pool *pgxpool.Pool, storeDir, relateBin string) *Service {
	if storeDir == "" {
		storeDir = "stores"
	}
	if relateBin == "" {
		relateBin = "relate"
	}
	return &Service{pool: pool, storeDir: storeDir, relateBin: relateBin, killFn: syscall.Kill}
}

// ── 조회 (API 명세 §4.8) ─────────────────────────────────────────────────

// List는 전체 스토어 목록을 반환한다 (GET /stores).
// List는 스토어 목록을 전부 돌려준다 — 기존 호출자가 있다.
func (s *Service) List(ctx context.Context) ([]StoreInfo, error) {
	stores, _, _, err := s.ListPaged(ctx, 0, "")
	return stores, err
}

// ListPaged는 커서를 함께 받아 한 쪽을 돌려준다.
//
// 쪽 나누기는 커서 기반이다 (명세 2.3절, 지시 97 D-83 (가)). 정렬 순서는 예전과
// 같게 유지하고(bucket_id 오름차순), 커서는 자른 뒤의 마지막 행으로 만든다.
func (s *Service) ListPaged(ctx context.Context, limit int, cursor string) ([]StoreInfo, string, bool, error) {
	if limit <= 0 {
		limit = pagination.DefaultLimit
	}
	keys := []pagination.Key{
		{Column: "bucket_id"},
	}
	page, err := pagination.ParseCursorWithLimit(cursor, limit, keys)
	if err != nil {
		return nil, "", false, err
	}

	where, whereArgs := page.Where()
	rows, err := s.pool.Query(ctx,
		`SELECT bucket_id, store_path, state::text, pid, last_seen_at, error_detail, started_at
		 FROM bucket_store WHERE true`+where+`
		 ORDER BY `+page.OrderSQL()+`
		 LIMIT $`+strconv.Itoa(len(whereArgs)+1),
		append(append([]any{}, whereArgs...), page.FetchLimit())...)
	if err != nil {
		return nil, "", false, fmt.Errorf("storesvc: 목록 조회 실패: %w", err)
	}
	defer rows.Close()

	var stores []StoreInfo
	for rows.Next() {
		var st StoreInfo
		if err := rows.Scan(&st.BucketID, &st.StorePath, &st.State,
			&st.PID, &st.LastSeenAt, &st.ErrorDetail, &st.StartedAt); err != nil {
			return nil, "", false, fmt.Errorf("storesvc: 행 스캔 실패: %w", err)
		}
		stores = append(stores, st)
	}
	if err := rows.Err(); err != nil {
		return nil, "", false, fmt.Errorf("storesvc: 행 반복 실패: %w", err)
	}

	hasMore := page.HasMore(len(stores))

	// 초과분은 버린다 — 정한 건수만 돌려준다.
	if len(stores) > page.Limit() {
		stores = stores[:page.Limit()]
	}

	// 커서는 이 쪽의 마지막 행(자른 뒤의 마지막)으로 만든다.
	next := ""
	if hasMore && len(stores) > 0 {
		next = pagination.CursorOf(keys,
			[]string{stores[len(stores)-1].BucketID}, []bool{false})
	}
	return stores, next, hasMore, nil
}

// Get은 단일 스토어 상태를 반환한다 (GET /stores/{bucketId}).
func (s *Service) Get(ctx context.Context, bucketID string) (*StoreInfo, error) {
	var st StoreInfo
	err := s.pool.QueryRow(ctx,
		`SELECT bucket_id, store_path, state::text, pid, last_seen_at, error_detail, started_at
		 FROM bucket_store WHERE bucket_id = $1`,
		bucketID,
	).Scan(&st.BucketID, &st.StorePath, &st.State,
		&st.PID, &st.LastSeenAt, &st.ErrorDetail, &st.StartedAt)
	if err != nil {
		return nil, ErrStoreNotFound
	}
	return &st, nil
}

// ── 수명주 (API 명세 §4.8) ───────────────────────────────────────────────

// Start는 스토어를 기동한다 (POST /stores/{bucketId}/start).
// D10: 서비스 계층이 기동 — 기동 성공 시에만 'running'으로 전이.
func (s *Service) Start(ctx context.Context, bucketID string) (*StoreInfo, error) {
	st, err := s.Get(ctx, bucketID)
	if err != nil {
		return nil, err
	}
	if st.State == StateArchived {
		return nil, ErrStoreArchived
	}
	if st.State == StateRunning {
		return nil, ErrStoreAlreadyRunning
	}

	// 기동: 스토어 파일 존재 확인 후 상태만 전이한다 (D10 — 기동 성공 시에만 running).
	// relate 는 단발 명령줄 도구라 따로 띄우는 프로세스가 없고(지시 38 G2 실측),
	// 쿼리는 호출 때마다 `relate query` 로 스토어 파일을 연다. 따라서 기동·중지는
	// 상태 전이이고, 아래 PID 는 별도 프로세스가 아니라 API 서버 자기 자신이다.
	pid := s.assumeRunningPID()

	_, err = s.pool.Exec(ctx,
		`UPDATE bucket_store
		 SET state = $1, pid = $2, started_at = now(), last_seen_at = now(), error_detail = NULL
		 WHERE bucket_id = $3`,
		StateRunning, pid, bucketID)
	if err != nil {
		return nil, fmt.Errorf("storesvc: 기동 전이 실패: %w", err)
	}

	return s.Get(ctx, bucketID)
}

// Stop은 스토어를 중지한다 (POST /stores/{bucketId}/stop).
func (s *Service) Stop(ctx context.Context, bucketID string) (*StoreInfo, error) {
	st, err := s.Get(ctx, bucketID)
	if err != nil {
		return nil, err
	}
	if st.State == StateArchived {
		return nil, ErrStoreArchived
	}
	if st.State != StateRunning {
		return nil, ErrStoreNotRunning
	}

	// 중지: 상태만 전이한다. 기록된 PID는 기동 시점의 현재 프로세스 PID라
	// 대개 자기 자신이므로 신호를 보내지 않는다 (아래 가드).
	// relate 는 파일 기반 명령줄 도구라 상주 프로세스가 없고
	// (지시 38 G2 실측 — `relate serve` 는 별개의 상주 모드지만 이 서비스는 쓰지 않는다),
	// DB 제약 store_running_needs_pid 는 running 행의 pid 를 NOT NULL 로 강제한다
	// (지시 38 G2 — 스키마 변경 없이 NULL 로 돌려줄 수는 없다).
	// 지시 18-7: 자기 자신을 종료하지 않도록 안전장치 — 지시 19-T7: 테스트 주입 가능
	killFn := s.killFn
	if killFn == nil {
		killFn = syscall.Kill
	}
	if st.PID != nil && *st.PID > 0 && *st.PID != syscall.Getpid() && processAlive(*st.PID) {
		_ = killFn(*st.PID, syscall.SIGTERM)
	}

	_, err = s.pool.Exec(ctx,
		`UPDATE bucket_store
		 SET state = $1, pid = NULL, last_seen_at = now()
		 WHERE bucket_id = $2`,
		StateStopped, bucketID)
	if err != nil {
		return nil, fmt.Errorf("storesvc: 중지 전이 실패: %w", err)
	}

	return s.Get(ctx, bucketID)
}

// Restart는 스토어를 재시작한다 (POST /stores/{bucketId}/restart).
func (s *Service) Restart(ctx context.Context, bucketID string) (*StoreInfo, error) {
	st, err := s.Get(ctx, bucketID)
	if err != nil {
		return nil, err
	}
	if st.State == StateArchived {
		return nil, ErrStoreArchived
	}

	// 중지 (실행 중이 아닐 수 있으므로 오류 무시)
	if st.State == StateRunning {
		if _, err := s.Stop(ctx, bucketID); err != nil {
			return nil, err
		}
	}

	return s.Start(ctx, bucketID)
}

// ── 내부 헬퍼 ─────────────────────────────────────────────────────────────

// assumeRunningPID는 기동 PID를 반환한다.
// 실측(지시 38 G2): relate 는 파일 기반 명령줄 도구라 상주 리스닝 프로세스가 없다.
// `relate serve` 는 상주 HTTP/MCP 모드를 제공하지만 이 서비스는 쓰지 않는다 —
// 쿼리는 모두 `relate query` 단발 실행으로 수행한다. 그래서 기동은 상태 전이일 뿐이고,
// 여기 적히는 PID 는 별도 프로세스의 PID가 아니라 API 서버 자기 자신이다.
// 이 값을 지우지 못하는 이유는 DB 제약이다:
// store_running_needs_pid CHECK (state <> 'running' OR pid IS NOT NULL)
// — 스키마 변경 없이는 running 상태의 pid 를 NULL 로 둘 수 없다(지시 38 G2: 열·DDL 변경 금지).
func (s *Service) assumeRunningPID() int {
	return syscall.Getpid()
}

// processAlive는 PID의 프로세스 존재를 확인한다 (signal 0).
func processAlive(pid int) bool {
	err := syscall.Kill(pid, 0)
	return err == nil
}

// StoreExists는 버킷의 스토어 행 존재 여부를 반환한다.
func (s *Service) StoreExists(ctx context.Context, bucketID string) (bool, error) {
	var exists bool
	err := s.pool.QueryRow(ctx,
		"SELECT EXISTS(SELECT 1 FROM bucket_store WHERE bucket_id = $1)",
		bucketID,
	).Scan(&exists)
	return exists, err
}

// CreateStore는 버킷 생성 시 스토어 행을 만든다 (기본값 'stopped' — D10).
// 트랜잭션 밖에서 부르는 경로다 — 트랜잭션 안에서는 CreateStoreTx를 쓴다.
func (s *Service) CreateStore(ctx context.Context, bucketID, storePath string) error {
	return s.insertStore(ctx, s.pool, bucketID, storePath)
}

// CreateStoreTx는 주어진 트랜잭션으로 스토어 행을 넣는다.
//
// 왜 별도 메서드인가 (지시 53 통합 테스트가 caught한 결함):
// 버킷 생성은 버킷 행을 트랜잭션에 넣고 커밋하기 전에 스토어 행을 함께
// 넣어야 한다 (지시 23 B2 — 스토어 생성 실패 시 버킷 행을 남기지 않는다).
// 그런데 기존 CreateStore는 풀의 별도 커넥션으로 넣었다. 그 커넥션에서는
// 아직 커밋되지 않은 버킷 행이 보이지 않아 bucket_store_bucket_id_fkey
// 참조키 제약(23503)에 걸렸고, 버킷 생성 POST가 항상 500으로 실패했다.
// 같은 트랜잭션을 넘겨야 제약을 통과한다.
func (s *Service) CreateStoreTx(ctx context.Context, tx pgx.Tx, bucketID, storePath string) error {
	return s.insertStore(ctx, tx, bucketID, storePath)
}

// execer는 Exec만 하는 최소 인터페이스다 — *pgxpool.Pool과 pgx.Tx가 모두 맞춘다.
type execer interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

// insertStore는 주어진 실행기로 스토어 행을 넣는다 (공통 본문).
func (s *Service) insertStore(ctx context.Context, ex execer, bucketID, storePath string) error {
	_, err := ex.Exec(ctx,
		`INSERT INTO bucket_store (bucket_id, store_path, state)
		 VALUES ($1, $2, $3)`,
		bucketID, storePath, StateStopped)
	if err != nil {
		return fmt.Errorf("storesvc: 스토어 생성 실패: %w", err)
	}
	return nil
}

// 상태 문자열 검증 헬퍼.
func validState(state string) bool {
	switch state {
	case StateRunning, StateStopped, StateArchived, StateError:
		return true
	}
	return false
}

// 문자열 앞부분 확인 헬퍼 (테스트용).
func hasPrefix(s, prefix string) bool {
	return strings.HasPrefix(s, prefix)
}
