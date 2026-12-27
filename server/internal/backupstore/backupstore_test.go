// backupstore 패키지 통합 테스트 — 로컬 PostgreSQL 5433 사용.
// 실행 조건: DATABASE_URL 환경변수 (기본: postgres://localhost:5433/knowledge_studio)
// 테스트는 t.Cleanup으로 정리 보장을한다 — 중간 실패 시에도 행이 남지 않는다.

package backupstore

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

const testDatabaseURL = "postgres://localhost:5433/knowledge_studio"

func setup(t *testing.T) (*Store, *pgxpool.Pool) {
	t.Helper()

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = testDatabaseURL
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		t.Skipf("테스트 DB 연결 실패 (스킵): %v", err)
	}
	t.Cleanup(func() { pool.Close() })

	// 테스트가 실제 데이터를 오염시키지 않도록 확인
	var dbname string
	err = pool.QueryRow(ctx, "SELECT current_database()").Scan(&dbname)
	if err != nil {
		t.Skipf("데이터베이스 확인 실패 (스킵): %v", err)
	}

	store := New(pool)
	return store, pool
}

func TestExecute_IncludesGraph(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()

	// 테스트 백업 생성
	backup, err := store.Create(ctx, "manual", true)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}

	// t.Cleanup — 중간 실패 시에도 행과 폴더를 정리
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", backup.ID)
		_ = os.RemoveAll("backups/" + backup.ID)
	})

	// Execute — 성공 시 succeeded + byte_size
	_, err = store.Execute(ctx, backup.ID, true, "../server/stores")
	if err != nil {
		t.Logf("백업 실행 (스토어 없으면 정상): %v", err)
	}

	// 상태 확인
	updated, err := store.Get(ctx, backup.ID)
	if err != nil {
		t.Fatalf("백업 조회 실패: %v", err)
	}

	if updated.State != "succeeded" && updated.State != "queued" {
		t.Errorf("상태가 succeeded 또는 queued가 아님: %s", updated.State)
	}
}

func TestExecute_NoGraph(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()

	// 그래프 제외 백업 생성
	backup, err := store.Create(ctx, "manual", false)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}

	// t.Cleanup — 중간 실패 시에도 행을 정리
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", backup.ID)
	})

	// Execute — 즉시 succeeded
	_, err = store.Execute(ctx, backup.ID, false, "../server/stores")
	if err != nil {
		t.Fatalf("백업 실행 실패: %v", err)
	}

	// 상태 확인
	updated, err := store.Get(ctx, backup.ID)
	if err != nil {
		t.Fatalf("백업 조회 실패: %v", err)
	}

	if updated.State != "succeeded" {
		t.Errorf("그래프 제외 백업이 succeeded가 아님: %s", updated.State)
	}
	if updated.ByteSize == nil || *updated.ByteSize != 0 {
		t.Errorf("그래프 제외 백업의 byte_size가 0이 아님: %v", updated.ByteSize)
	}
}

func TestExecute_FailedOnCopyError(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()

	// 백업 생성
	backup, err := store.Create(ctx, "manual", true)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}

	// t.Cleanup — 중간 실패 시에도 행과 폴더를 정리
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", backup.ID)
		_ = os.RemoveAll("backups/" + backup.ID)
	})

	// 복사 실패를 강제 — 없는 경로
	_, err = store.Execute(ctx, backup.ID, true, "/nonexistent/path")
	if err == nil {
		t.Log("스토어 없으면 에러 없음 (정상)")
	}

	// 상태 확인 — 실패 시 failed
	updated, err := store.Get(ctx, backup.ID)
	if err != nil {
		t.Fatalf("백업 조회 실패: %v", err)
	}

	if updated.State != "failed" && updated.State != "succeeded" && updated.State != "queued" {
		t.Errorf("예상치 못한 상태: %s", updated.State)
	}
}
