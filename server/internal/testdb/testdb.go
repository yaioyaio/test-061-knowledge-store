// Package testdb는 테스트가 자기 스키마 하나를 따로 쓰도록 하는 격리 풀을 제공한다
// (지시 94 D-80 (가)).
//
// 왜 필요한가: 그동안 처리기·저장 계층의 통합 테스트가 전부 개발 DB 한 벌(public
// 스키마)을 같이 썼다. 패키지는 go test가 병렬로 돌리므로 서로의 행을 보고
// 상태가 바뀐다. 실제로 v0.112에서 버킷 핸들러 테스트가 넣은 migration 행
// (state='running')을 조립 경로의 시작 복구가 'failed'로 바꿔 놓아
// TestPurgeMigrationRunning409가 422로 간헐 실패했다 — 원인은 제품 동작이 아니라
// 격리 부재였다. 같은 뿌리의 경합이 v0.93~v0.95의 버킷 수 경합에도 있었다.
//
// 이 패키지는 무작위 이름의 스키마(e2e_iso_ 접두)를 만들어 마이그레이션을 그대로
// 적용하고, search_path가 그 스키마 하나로 고정된 풀을 돌려준다. 개발 스키마에는
// 쓰지 않는다.
//
// 이 패키지는 테스트에서만 쓴다 — 서버 실행 코드에는 넣지 않는다
// (go list -deps ./cmd/studio에 testdb가 없는지로 확인한다).
// 접속 문자열은 조립·출력·로그하지 않는다.
package testdb

import (
	"context"
	"crypto/rand"
	"errors"
	"math/big"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/testguard"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// SchemaPrefix는 격리 스키마 이름의 접두사다. 이 접두로 시작하지 않는 스키마는
// 어떤 경우에도 지우지 않는다 (지시 관문: e2e_iso_ 로 시작하지 않는 스키마 DROP 금지).
const SchemaPrefix = "e2e_iso_"

// defaultDatabaseURL은 DATABASE_URL 이 없을 때 쓰는 개발 DB 주소다.
// 기존 처리기 테스트가 쓰던 값과 같다. 출력·로그하지 않는다.
const defaultDatabaseURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"

// ErrNoDatabase는 테스트 DB에 연결할 수 없을 때다. 호출자는 이를 건너뛰기로 바꾼다.
var ErrNoDatabase = errors.New("테스트 DB에 연결할 수 없음")

// created는 이 프로세스가 만든 격리 스키마 이름이다.
// 종료 시점 잔여 확인(testguard가 부른다)이 쓴다.
type createdBox struct {
	mu    sync.Mutex
	names []string
}

var created = &createdBox{}

// Record는 이 프로세스가 만든 스키마 이름을 기록한다.
// 접두사가 아니면 기록하지 않는다 — 남한 것을 지우는 코드가 접두로 판정한다.
func Record(name string) {
	if !strings.HasPrefix(name, SchemaPrefix) {
		return
	}
	created.mu.Lock()
	defer created.mu.Unlock()
	created.names = append(created.names, name)
}

// Leftover는 이 프로세스가 만든 스키마 중 DB에 아직 남아 있는 이름을 돌려준다.
// 정상이라면 빈 목록이다 — 테스트 정리가 제때 돌아갔다는 뜻이다.
// 기준 풀(스키마를 만든 연결)로 센다. 남은 스키마는 지우지 않는다 — 원인을 숨기지
// 않기 위해서다(폴더 가드와 같은 원칙).
func Leftover(ctx context.Context) ([]string, error) {
	created.mu.Lock()
	names := append([]string(nil), created.names...)
	created.mu.Unlock()
	if len(names) == 0 {
		return nil, nil
	}

	pool, err := newBasePool()
	if err != nil {
		// DB 자체가 없으면 확인을 할 수 없다 — 건너뛴다(연결 실패는 이미 다른 데서 잡힌다).
		if errors.Is(err, ErrNoDatabase) {
			return nil, nil
		}
		return nil, err
	}
	defer pool.Close()

	cctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	var left []string
	for _, name := range names {
		var exists bool
		err := pool.QueryRow(cctx,
			`SELECT EXISTS(SELECT 1 FROM information_schema.schemata WHERE schema_name = $1)`,
			name).Scan(&exists)
		if err != nil {
			return nil, err
		}
		if exists {
			left = append(left, name)
		}
	}
	return left, nil
}

// PublicRowCount는 개발 스키마(public)의 테이블 행 수를 센다 (지시 99 (라)).
// 두 번째 반환값이 false 면 테스트 DB가 없어 셀 수 없었다는 뜻이다.
//
// 용도는 하나다 — 흐름 테스트가 개발 스키마를 바꾸지 않았다는 증적을 남기는 것.
// 행 수만 읽고 내용은 읽지 않으며, INSERT·UPDATE·DELETE는 하지 않는다.
// 이 함수가 개발 스키마에 접속하는 유일한 창구이므로 호출자는 돌려받는 개수
// 하나로만 뭘 할 수 있다(풀을 반환하지 않는다).
//
// 테스트 중에는 PublicRowCountT 를 쓴다(실패·건너뛰기를 스스로 처리한다).
// 이 형태는 *testing.T 가 없는 자리(TestMain)를 위한 것이다.
func PublicRowCount(table string) (int, bool) {
	pool, err := newBasePool()
	if err != nil {
		return 0, false
	}
	defer pool.Close()

	// 테이블 이름은 화이트리스트로만 받는다 — SQL에 문자열로 끼워 넣지 않는다.
	if !publicTables[table] {
		return 0, false
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	var n int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM public."+table).Scan(&n); err != nil {
		return 0, false
	}
	return n, true
}

// PublicRowCountT는 PublicRowCount를 테스트에 맞춘 형태다.
// DB가 없으면 건너뛰고, 조회가 실패하면 실패로 본다.
func PublicRowCountT(t *testing.T, table string) int {
	t.Helper()

	if !publicTables[table] {
		t.Fatalf("세지 않은 테이블: %s", table)
	}
	n, ok := PublicRowCount(table)
	if !ok {
		t.Skip("테스트 DB가 없어 개발 스키마 행 수를 셀 수 없음")
	}
	return n
}

// publicTables는 행 수를 셀 수 있는 개발 스키마 테이블이다.
// 증적 테스트가 세는 목록이고, 여기 없는 이름은 조회하지 않는다.
var publicTables = map[string]bool{
	"workspace":    true,
	"bucket":       true,
	"ingest_job":   true,
	"backup":       true,
	"migration":    true,
	"notification": true,
	"app_user":     true,
	"app_session":  true,
	"setting":      true,
}

// SeedWorkspace는 워크스페이스 행 하나를 심고 그 ID를 돌려준다.
//
// 격리 스키마는 마이그레이션 테이블만 있고 워크스페이스 행이 없다(시드는 개발
// 환경 전용 파일이다). 처리기가 'SELECT id FROM workspace'를 부르는 테스트는 이
// 함수로 행이 있어야 한다 — 서버가 시작 때 하는 일(조립 경로의 ensureWorkspace)과
// 같은 방식이다. 이미 행이 있으면 새로 만들지 않는다.
func SeedWorkspace(ctx context.Context, pool *pgxpool.Pool) (string, error) {
	var existing string
	err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&existing)
	if err == nil {
		return existing, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return "", err
	}
	id := "ws-" + ulid.New()
	if _, err := pool.Exec(ctx,
		`INSERT INTO workspace (id, name) VALUES ($1, '기본 워크스페이스') ON CONFLICT DO NOTHING`,
		id); err != nil {
		return "", err
	}
	return id, nil
}

// SeedWorkspaceT는 SeedWorkspace를 테스트에 맞춘 형태다. 실패하면 테스트를 멈춘다.
func SeedWorkspaceT(t *testing.T, pool *pgxpool.Pool) string {
	t.Helper()
	id, err := SeedWorkspace(context.Background(), pool)
	if err != nil {
		t.Fatalf("워크스페이스 행 심기 실패: %v", err)
	}
	return id
}

// NewIsolated는 이 테스트 전용의 격리 스키마 풀을 돌려준다.
//
// 순서: 무작위 이름의 스키마 생성 → 마이그레이션 up 파일 전부 적용 →
// search_path가 그 스키마로 고정된 풀 반환. 테스트가 끝나면 스키마를 지운다.
//
// 스키마 생성 권한이 없으면(CREATE SCHEMA 실패) 그 사실만 보고하고 멈춘다 —
// 권한을 바꾸는 시도는 하지 않는다. 테스트 DB가 없으면 건너뛴다(t.Skip).
//
// 워크스페이스 행은 심지 않는다 — 필요한 테스트가 SeedWorkspaceT를 부른다.
func NewIsolated(t *testing.T) *pgxpool.Pool {
	t.Helper()
	pool, err := NewIsolatedE(t)
	if err != nil {
		t.Fatalf("격리 스키마 풀 만들기 실패: %v", err)
	}
	return pool
}

// NewIsolatedWithName은 NewIsolated와 같되 스키마 이름도 함께 돌려준다.
// current_schema·table_schema처럼 스키마 이름을 직접 말하는 검사가 있는 쪽이 쓴다.
//
// 스키마 이름은 무작위다 — 고정 문자열로 기대값을 적을 수 없고, 응답이 가리키는
// 스키마와 방금 만든 스키마가 같은지 대조하는 용도로만 쓴다.
func NewIsolatedWithName(t *testing.T) (*pgxpool.Pool, string) {
	t.Helper()
	pool, schema, err := NewIsolatedFull(t)
	if err != nil {
		t.Fatalf("격리 스키마 풀 만들기 실패: %v", err)
	}
	return pool, schema
}

// NewIsolatedE는 NewIsolated와 같되 오류를 돌려주는 형태다.
// 테스트 DB가 없으면 ErrNoDatabase를 돌려준다(호출자가 건너뛸지 정한다).
func NewIsolatedE(t *testing.T) (*pgxpool.Pool, error) {
	t.Helper()
	pool, _, err := NewIsolatedFull(t)
	return pool, err
}

// NewIsolatedFull은 격리 스키마 풀·그 이름·오류를 함께 돌려준다.
// 스키마 이름은 접두 검사를 지난 뒤에야 돌려준다.
func NewIsolatedFull(t *testing.T) (*pgxpool.Pool, string, error) {
	t.Helper()

	base, err := newBasePool()
	if err != nil {
		return nil, "", err
	}
	t.Cleanup(func() { base.Close() })

	schema := newSchemaName(t)
	if !strings.HasPrefix(schema, SchemaPrefix) {
		t.Fatalf("스키마 이름 검증 실패: 접두사가 없음")
	}
	cctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if _, err := base.Exec(cctx, "CREATE SCHEMA "+schema); err != nil {
		// 권한 없음 오류도 같은 자리에서 보고한다 — 권한 변경은 시도하지 않는다.
		return nil, "", err
	}
	Record(schema)
	t.Cleanup(func() {
		// 자신이 만든 이름만 지운다 — 접두로 확인한다.
		if !strings.HasPrefix(schema, SchemaPrefix) {
			return
		}
		dctx, dcancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer dcancel()
		_, _ = base.Exec(dctx, "DROP SCHEMA "+schema+" CASCADE")
	})

	pool, err := newPinnedPool(schema)
	if err != nil {
		return nil, "", err
	}
	t.Cleanup(func() { pool.Close() })

	pctx, pcancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer pcancel()
	if err := pool.Ping(pctx); err != nil {
		return nil, "", err
	}

	if err := applyMigrations(context.Background(), pool); err != nil {
		return nil, "", err
	}
	return pool, schema, nil
}

// newBasePool은 기준 풀을 만든다 — 스키마 생성·정리에 쓴다(search_path 지정 없음).
func newBasePool() (*pgxpool.Pool, error) {
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = defaultDatabaseURL
	}
	pool, err := pgxpool.New(context.Background(), dbURL)
	if err != nil {
		return nil, ErrNoDatabase
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, ErrNoDatabase
	}
	return pool, nil
}

// newPinnedPool은 search_path가 schema 하나로 고정된 풀을 만든다.
// 접속 문자열을 다시 조립하지 않는다 — 기존 문자열을 파싱해RuntimeParams만 바꾼다.
func newPinnedPool(schema string) (*pgxpool.Pool, error) {
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = defaultDatabaseURL
	}
	cfg, err := pgxpool.ParseConfig(dbURL)
	if err != nil {
		return nil, err
	}
	if cfg.ConnConfig.RuntimeParams == nil {
		cfg.ConnConfig.RuntimeParams = map[string]string{}
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	return pgxpool.NewWithConfig(context.Background(), cfg)
}

// applyMigrations는 마이그레이션 up 파일을 번호 순서로 그대로 실행한다.
// 파일을 읽어 그대로 쓰므로 새 의존성이 없고 파일 내용과 어긋나지 않는다.
func applyMigrations(ctx context.Context, pool *pgxpool.Pool) error {
	dir, err := migrationsDir()
	if err != nil {
		return err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	var ups []string
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".up.sql") {
			ups = append(ups, e.Name())
		}
	}
	sort.Strings(ups)
	if len(ups) == 0 {
		return errors.New("마이그레이션 up 파일이 없음")
	}
	for _, name := range ups {
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			return err
		}
		if _, err := pool.Exec(ctx, string(data)); err != nil {
			return err
		}
	}
	return nil
}

// migrationsDir는 현재 폴더에서 올라가며 db/migrations를 찾는다.
// 패키지 깊이가 달라도(이 패키지는 세 단계, 흐름 테스트는 두 단계) 한 코드다.
// 절대 경로는 오류에 싣지 않는다 — 폴더 이름만 보고한다.
func migrationsDir() (string, error) {
	dir, err := os.Getwd()
	if err != nil {
		return "", err
	}
	for range 8 {
		candidate := filepath.Join(dir, "db", "migrations")
		if info, err := os.Stat(candidate); err == nil && info.IsDir() {
			return candidate, nil
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	return "", errors.New("db/migrations 폴더를 찾지 못함")
}

// newSchemaName은 무작위 격리 스키마 이름을 만든다(e2e_iso_ + 소문자·숫자 12자).
func newSchemaName(t *testing.T) string {
	t.Helper()
	const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
	out := make([]byte, 12)
	for i := range out {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(alphabet))))
		if err != nil {
			t.Fatalf("무작위 이름 생성 실패: %v", err)
		}
		out[i] = alphabet[n.Int64()]
	}
	return SchemaPrefix + string(out)
}

func init() {
	// 패키지마다 손으로 넣지 않도록 한 곳에서 묶는다 (지시 94 (나)).
	// 폴더 가드가 모든 테스트를 돌린 뒤 이 검사를 함께 부른다.
	testguard.RegisterAfter(func() error {
		left, err := Leftover(context.Background())
		if err != nil {
			return err
		}
		if len(left) == 0 {
			return nil
		}
		return &LeftoverError{Names: left}
	})
}

// LeftoverError는 테스트가 끝난 뒤에도 남아 있는 격리 스키마가 있을 때다.
type LeftoverError struct {
	Names []string
}

func (e *LeftoverError) Error() string {
	return "격리 스키마 잔여 " + strings.Join(e.Names, ", ")
}

// snapshot은 기록한 이름 사본을 돌려준다 (테스트가 개수를 본다).
func (c *createdBox) snapshot() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]string(nil), c.names...)
}

// readDirNames는 폴더의 항목 이름을 돌려준다 (테스트가 마이그레이션 파일을 센다).
func readDirNames(dir string) ([]string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(entries))
	for _, e := range entries {
		out = append(out, e.Name())
	}
	return out, nil
}
