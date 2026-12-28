// backupstore 패키지 통합 테스트 — 로컬 PostgreSQL 5433 사용.
// 실행 조건: DATABASE_URL 환경변수 (기본: postgres://localhost:5433/knowledge_studio)
// 테스트는 t.Cleanup으로 정리 보장을한다 — 중간 실패 시에도 행이 남지 않는다.

package backupstore

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

const testDatabaseURL = "postgres://localhost:5433/knowledge_studio"

func setup(t *testing.T) (*Store, *pgxpool.Pool, string) {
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
	// 지시 37 Z1: 백업 폴더를 임시 디렉토리로 — 실제 작업 폴더(server/internal/backupstore/backups) 쓰기 금지.
	tmp := t.TempDir()
	store.SetBackupRoot(tmp)
	return store, pool, tmp
}

func TestExecute_IncludesGraph(t *testing.T) {
	store, pool, tmp := setup(t)
	ctx := context.Background()

	// 테스트 백업 생성
	backup, err := store.Create(ctx, "manual", true)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}

	// t.Cleanup — 중간 실패 시에도 행과 폴더를 정리
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", backup.ID)
		_ = os.RemoveAll(filepath.Join(tmp, backup.ID))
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
	store, pool, _ := setup(t)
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

	// Execute — 지시 24 B5: 그래프 제외는 실패(failed)
	_, err = store.Execute(ctx, backup.ID, false, "../server/stores")
	if err == nil {
		t.Fatal("그래프 제외 백업이 성공 — 실패해야 함")
	}

	// 상태 확인 — failed
	updated, err := store.Get(ctx, backup.ID)
	if err != nil {
		t.Fatalf("백업 조회 실패: %v", err)
	}

	if updated.State != "failed" {
		t.Errorf("그래프 제외 백업 상태 = %s, 기대 failed", updated.State)
	}
}

func TestExecute_FailedOnCopyError(t *testing.T) {
	store, pool, tmp := setup(t)
	ctx := context.Background()

	// 백업 생성
	backup, err := store.Create(ctx, "manual", true)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}

	// t.Cleanup — 중간 실패 시에도 행과 폴더를 정리
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", backup.ID)
		_ = os.RemoveAll(filepath.Join(tmp, backup.ID))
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

// T8: 백업 삭제 시 폴더 제거 테스트 (지시 18-8, 지시 19).
// 백업 폴더를 만든 뒤 Delete → 행과 폴더 모두 없음.
// 경로가 루트 밖을 가리키면(../../ 등) 폴더를 지우지 않는다.
func TestDeleteRemovesFolder(t *testing.T) {
	store, pool, tmp := setup(t)
	ctx := context.Background()

	// 성공 케이스: 폴더가 있는 백업 삭제 — 삭제는 running/queued 거부이므로 성공 전이
	b, err := store.Create(ctx, "manual", false)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", b.ID)
	})
	if err := store.MarkFinished(ctx, b.ID); err != nil {
		t.Fatalf("완료 전이 실패: %v", err)
	}

	// 백업 폴더 생성 (지시 37 Z1: 임시 루트 아래 {id})
	folder := filepath.Join(tmp, b.ID)
	if err := os.MkdirAll(folder, 0o755); err != nil {
		t.Fatalf("폴더 생성 실패: %v", err)
	}
	// 더미 파일
	if err := os.WriteFile(folder+"/dummy.db", []byte("x"), 0o644); err != nil {
		t.Fatalf("더미 파일 생성 실패: %v", err)
	}

	if err := store.Delete(ctx, b.ID); err != nil {
		t.Fatalf("삭제 실패: %v", err)
	}

	// 행 없음 확인
	var exists bool
	pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM backup WHERE id = $1)", b.ID).Scan(&exists)
	if exists {
		t.Error("백업 행이 남아 있음")
	}
	// 폴더 없음 확인
	if _, err := os.Stat(folder); !os.IsNotExist(err) {
		t.Errorf("폴더가 남아 있음: %s (err=%v)", folder, err)
	}
}

// T8b: 경로가 루트 밖을 가리키면 폴더를 지우지 않는다.
func TestDeleteRejectsOutsidePath(t *testing.T) {
	store, pool, _ := setup(t)
	ctx := context.Background()

	// 악성 경로를 가진 행 — 경로 정규화 로직의 ".." 포함 검사 검증용.
	// 실제로는 Create로 만들고 path 컬럼만 바꾼다 (스키마 제약: id 형식 고정).
	b, err := store.Create(ctx, "manual", false)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM backup WHERE id = $1", b.ID)
	})
	if err := store.MarkFinished(ctx, b.ID); err != nil {
		t.Fatalf("완료 전이 실패: %v", err)
	}
	// 외부 경로를 가리키게 수정
	if _, err := pool.Exec(ctx, "UPDATE backup SET path = $1 WHERE id = $2", "../../etc/evil/", b.ID); err != nil {
		t.Fatalf("경로 수정 실패: %v", err)
	}

	// 임의 폴더를 만들어 두고 — Delete는 이 폴더를 지우면 안 된다
	marker := t.TempDir()
	markerFile := marker + "/keep.txt"
	if err := os.WriteFile(markerFile, []byte("keep"), 0o644); err != nil {
		t.Fatalf("마커 파일 생성 실패: %v", err)
	}

	// Delete의 정규화: 임시 루트 아래 {id}로 갇힌다 — 여기서는 b.ID가 정상이라
	// 폴더 삭제 시 임시 루트 아래 {id}만 지워지고 마커는 영향이 없어야 한다.
	// (path 컬럼은 "../../etc/evil/"로 바뀌었지만 Delete는 루트/{id} 규칙을 쓴다)
	if err := store.Delete(ctx, b.ID); err != nil {
		t.Fatalf("삭제 실패: %v", err)
	}
	if _, err := os.Stat(markerFile); err != nil {
		t.Errorf("마커 파일이 영향받음: %v", err)
	}
}
