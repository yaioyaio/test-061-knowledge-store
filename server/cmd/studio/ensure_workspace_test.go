// 지시 88 D-74 (나) — 워크스페이스 행 보장 함수(ensureWorkspace)의 단위 테스트.
//
// 격리 스키마로 검증한다 (지시 87 규칙 — 전역 상태 변경은 격리 스키마에서만).
// 네 경우를 확인한다: 빈 스키마에서 1행 생성, 다시 호출 시 그대로, 이름 변경 후
// 호출 시 이름 불변, 8개 고루틴 동시 호출 시 1행.
package main

import (
	"context"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// TestEnsureWorkspace는 워크스페이스 행 보장의 네 경로를 확인한다.
func TestEnsureWorkspace(t *testing.T) {
	ctx := context.Background()

	// 새 격리 스키마를 직접 만들어 빈 상태에서 시작한다 (서버 조립 없이 풀만).
	// 이 테스트의 주장은 보장 함수의 동작이므로 조립 경로는 필요 없다.
	base := e2ePool(t)
	schema := e2eIsoSchemaName(t)
	cctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := base.Exec(cctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatalf("격리 스키마 생성 실패: %v", err)
	}
	e2eIsoRecord(schema)
	t.Cleanup(func() {
		if !hasIsoPrefix(schema) {
			return
		}
		cctx, ccancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer ccancel()
		_, _ = base.Exec(cctx, "DROP SCHEMA "+schema+" CASCADE")
	})

	// 마이그레이션 적용 — 워크스페이스 테이블만 생기게.
	migPool := newBarePool(t, schema)
	applyMigrations(t, migPool)

	// 조립 전에 행이 없는지 확인.
	var before int
	if err := migPool.QueryRow(ctx, "SELECT count(*) FROM workspace").Scan(&before); err != nil {
		t.Fatalf("워크스페이스 행 수 조회 실패: %v", err)
	}
	if before != 0 {
		t.Fatalf("초기 워크스페이스 행 수 = %d, 기대 0", before)
	}

	// ① 빈 스키마에서 호출하면 1행이 생긴다.
	log := newTestLogger()
	if err := ensureWorkspace(ctx, migPool, log); err != nil {
		t.Fatalf("보장 호출 실패: %v", err)
	}
	var id1, name1 string
	if err := migPool.QueryRow(ctx,
		"SELECT id, name FROM workspace LIMIT 1").Scan(&id1, &name1); err != nil {
		t.Fatalf("행 조회 실패: %v", err)
	}
	if name1 != "기본 워크스페이스" {
		t.Errorf("생성된 이름 = %q, 기대 '기본 워크스페이스'", name1)
	}
	var count1 int
	if err := migPool.QueryRow(ctx, "SELECT count(*) FROM workspace").Scan(&count1); err != nil {
		t.Fatalf("행 수 조회 실패: %v", err)
	}
	if count1 != 1 {
		t.Fatalf("첫 호출 후 행 수 = %d, 기대 1", count1)
	}

	// ② 다시 호출하면 그대로 1행·id 불변.
	if err := ensureWorkspace(ctx, migPool, log); err != nil {
		t.Fatalf("재호장 호출 실패: %v", err)
	}
	var id2 string
	if err := migPool.QueryRow(ctx, "SELECT id FROM workspace LIMIT 1").Scan(&id2); err != nil {
		t.Fatalf("행 재조회 실패: %v", err)
	}
	if id2 != id1 {
		t.Errorf("재호장 후 id = %q, 최초 %q와 다름", id2, id1)
	}
	var count2 int
	if err := migPool.QueryRow(ctx, "SELECT count(*) FROM workspace").Scan(&count2); err != nil {
		t.Fatalf("행 수 재조회 실패: %v", err)
	}
	if count2 != 1 {
		t.Fatalf("재호장 후 행 수 = %d, 기대 1", count2)
	}

	// ③ 이름을 바꾼 뒤 호출하면 이름이 불변이다 (기존 값 보호).
	if _, err := migPool.Exec(ctx, "UPDATE workspace SET name = '사용자가 바꾼 이름' WHERE id = $1", id1); err != nil {
		t.Fatalf("이름 변경 실패: %v", err)
	}
	if err := ensureWorkspace(ctx, migPool, log); err != nil {
		t.Fatalf("이름 변경 후 호출 실패: %v", err)
	}
	var name3 string
	if err := migPool.QueryRow(ctx, "SELECT name FROM workspace LIMIT 1").Scan(&name3); err != nil {
		t.Fatalf("이름 재조회 실패: %v", err)
	}
	if name3 != "사용자가 바꾼 이름" {
		t.Errorf("호장 후 이름 = %q, 기대 '사용자가 바꾼 이름' (기존 값 보호)", name3)
	}

	// ④ 8개 고루틴으로 동시에 호출해도 1행.
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_ = ensureWorkspace(ctx, migPool, log)
		}()
	}
	wg.Wait()
	var count4 int
	if err := migPool.QueryRow(ctx, "SELECT count(*) FROM workspace").Scan(&count4); err != nil {
		t.Fatalf("동시 호출 후 행 수 조회 실패: %v", err)
	}
	if count4 != 1 {
		t.Errorf("동시 8호장 후 행 수 = %d, 기대 1", count4)
	}
}

// hasIsoPrefix는 스키마 이름이 접두사인지 확인한다 (정리 시 사용).
func hasIsoPrefix(name string) bool {
	return len(name) >= 8 && name[:8] == "e2e_iso_"
}

// newBarePool은 주어진 스키마에 search_path를 고정한 풀을 만든다.
// 접속 설정은 e2ePool과 같은 값(DATABASE_URL 또는 기본값)을 쓰되, 접속 문자열을
// 조립·출력·로그하지 않는다 — pgxpool.Config의 RuntimeParams로만 지정한다.
func newBarePool(t *testing.T, schema string) *pgxpool.Pool {
	t.Helper()
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = testDatabaseURL
	}
	cfg, err := pgxpool.ParseConfig(dbURL)
	if err != nil {
		t.Fatalf("접속 설정 파싱 실패: %v", err)
	}
	if cfg.ConnConfig.RuntimeParams == nil {
		cfg.ConnConfig.RuntimeParams = map[string]string{}
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatalf("격리 풀 생성 실패: %v", err)
	}
	t.Cleanup(func() { pool.Close() })
	pctx, pcancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer pcancel()
	if err := pool.Ping(pctx); err != nil {
		t.Fatalf("격리 풀 Ping 실패: %v", err)
	}
	return pool
}

// applyMigrations는 마이그레이션 up 파일을 순서대로 실행한다.
func applyMigrations(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	migDir := filepath.Join("..", "..", "..", "db", "migrations")
	entries, err := os.ReadDir(migDir)
	if err != nil {
		t.Fatalf("마이그레이션 폴더 읽기 실패: %v", err)
	}
	var ups []string
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".up.sql") {
			ups = append(ups, e.Name())
		}
	}
	sort.Strings(ups)
	if len(ups) == 0 {
		t.Fatalf("마이그레이션 up 파일이 없음")
	}
	for _, name := range ups {
		data, err := os.ReadFile(filepath.Join(migDir, name))
		if err != nil {
			t.Fatalf("마이그레이션 읽기 실패: %v", err)
		}
		if _, err := pool.Exec(context.Background(), string(data)); err != nil {
			t.Fatalf("마이그레이션 실행 실패 (%s): %v", name, err)
		}
	}
}

// newTestLogger는 로거를 만든다 (ensureWorkspace의 로그 인자용).
func newTestLogger() *logging.Logger {
	return logging.New()
}
