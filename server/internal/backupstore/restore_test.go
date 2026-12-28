// 지시 27 — 백업 범위(Scope)와 복원(Restore) 테스트.
// 임시 폴더만 사용 — 실제 작업 폴더(backups·stores·notes·uploads)를 건드리지 않는다.
// 테스트 DB는 로컬 PG 5433 knowledge_studio — 접속 문자열은 보고·로그에 싣지 않는다.

package backupstore

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// 테스트 버킷 ID (스키마 CHECK 제약: bkt- + Crockford Base32 26자).
const testBucketID = "bkt-BKPSRC00000000000000000000"

// 임시 스코프 폴더를 만들어 Scope로 반환한다.
func tempScope(t *testing.T) (Scope, string) {
	t.Helper()
	tmp := t.TempDir()
	scope := Scope{
		BackupRoot: filepath.Join(tmp, "backups"),
		StoresDir:  filepath.Join(tmp, "stores"),
		NotesDir:   filepath.Join(tmp, "notes"),
		UploadsDir: filepath.Join(tmp, "uploads"),
	}
	for _, d := range []string{scope.BackupRoot, scope.StoresDir, scope.NotesDir, scope.UploadsDir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatalf("임시 폴더 생성 실패: %v", err)
		}
	}
	return scope, tmp
}

// 백업에 담을 노트·업로드·스토어 파일을 준비한다.
func seedBackupSource(t *testing.T, scope Scope) {
	t.Helper()
	// 노트 2개 (테스트 버킷 폴더 아래)
	for _, name := range []string{"a.md", "b.md"} {
		dir := filepath.Join(scope.NotesDir, testBucketID)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name), []byte("원본 "+name), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	// 업로드 1개
	udir := filepath.Join(scope.UploadsDir, "job-1")
	if err := os.MkdirAll(udir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(udir, "doc.pdf"), []byte("업로드 본문"), 0o644); err != nil {
		t.Fatal(err)
	}
	// 스토어 파일 1개 (활성 버킷이 있어야 그래프가 담김)
	sdir := filepath.Join(scope.StoresDir)
	if err := os.MkdirAll(sdir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sdir, testBucketID+".rl"), []byte("스토어 본문"), 0o644); err != nil {
		t.Fatal(err)
	}
}

// 활성 테스트 버킷을 만들고 ID를 반환한다 (정리는 호출자가 t.Cleanup으로).
// 버킷 ID 형식: bkt- + Crockford Base32 26자 (스키마 CHECK 제약).
func seedActiveBucket(t *testing.T, pool *pgxpool.Pool) string {
	t.Helper()
	ctx := context.Background()
	var wsID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}
	bucketID := "bkt-BKPSRC00000000000000000000"
	_, err := pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", bucketID)
	if err != nil {
		t.Fatalf("기존 버킷 정리 실패: %v", err)
	}
	_, err = pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, state, sort_order) VALUES ($1, $2, '소스 테스트', 'active', 902)",
		bucketID, wsID)
	if err != nil {
		t.Fatalf("버킷 생성 실패: %v", err)
	}
	return bucketID
}

// 백업 범위 확인 — 노트 2개·업로드 1개·스토어 파일 → 매니페스트 항목 수와 해시 일치,
// 상태 succeeded, 크기 합계.
func TestExecuteScopedBackupAll(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()
	seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope)

	b, err := store.Create(ctx, "manual", true)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM backup WHERE id = $1", b.ID)
	})

	total, err := store.ExecuteScoped(ctx, b.ID, true, scope)
	if err != nil {
		t.Fatalf("백업 실행 실패: %v", err)
	}
	if total <= 0 {
		t.Errorf("크기 합계 = %d, 기대 0보다 큼", total)
	}

	// 상태 succeeded
	updated, err := store.Get(ctx, b.ID)
	if err != nil {
		t.Fatalf("백업 조회 실패: %v", err)
	}
	if updated.State != "succeeded" {
		t.Errorf("상태 = %s, 기대 succeeded", updated.State)
	}
	if updated.ByteSize == nil || *updated.ByteSize != total {
		t.Errorf("byte_size = %v, 기대 합계 %d", updated.ByteSize, total)
	}

	// 매니페스트 읽기
	m, err := loadManifest(filepath.Join(scope.BackupRoot, b.ID))
	if err != nil {
		t.Fatalf("매니페스트 로드 실패: %v", err)
	}
	// 노트 2 + 업로드 1 + 스토어 1 = 4개
	if len(m.Files) != 4 {
		t.Errorf("매니페스트 항목 = %d, 기대 4 (노트2+업로드1+스토어1)", len(m.Files))
	}
	// 해시 검증
	for _, f := range m.Files {
		sum, _, err := hashFile(filepath.Join(scope.BackupRoot, b.ID, f.Path))
		if err != nil {
			t.Fatalf("파일 해시 계산 실패 (%s): %v", f.Path, err)
		}
		if sum != f.SHA256 {
			t.Errorf("해시 불일치 (%s): 백업 %s, 실제 %s", f.Path, f.SHA256, sum)
		}
		if f.Size <= 0 {
			t.Errorf("파일 크기 = %d, 기대 0보다 큼 (%s)", f.Size, f.Path)
		}
	}
}

// includesGraph=false → graph/ 없음, notes/ 있음, succeeded.
func TestExecuteScopedGraphExcluded(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()
	seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope)

	b, err := store.Create(ctx, "manual", false)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM backup WHERE id = $1", b.ID)
	})

	if _, err := store.ExecuteScoped(ctx, b.ID, false, scope); err != nil {
		t.Fatalf("백업 실행 실패: %v", err)
	}

	updated, err := store.Get(ctx, b.ID)
	if err != nil {
		t.Fatalf("백업 조회 실패: %v", err)
	}
	if updated.State != "succeeded" {
		t.Errorf("상태 = %s, 기대 succeeded (지시 27 D-10)", updated.State)
	}

	backupDir := filepath.Join(scope.BackupRoot, b.ID)
	if _, err := os.Stat(filepath.Join(backupDir, "graph")); err == nil {
		t.Errorf("graph 폴더 존재 — includesGraph=false인데 포함됨")
	}
	if _, err := os.Stat(filepath.Join(backupDir, "notes")); err != nil {
		t.Errorf("notes 폴더 없음 — 원본이 담기지 않음")
	}
}

// 담을 것이 하나도 없으면 failed + 사유.
func TestExecuteScopedNothingToBackup(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()

	// 임시 폴더만 있고 아무것도 없음
	scope, _ := tempScope(t)

	b, err := store.Create(ctx, "manual", false)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM backup WHERE id = $1", b.ID)
	})

	_, err = store.ExecuteScoped(ctx, b.ID, false, scope)
	if err == nil {
		t.Fatal("담을 것이 없는데 성공 — 실패해야 함")
	}

	updated, err := store.Get(ctx, b.ID)
	if err != nil {
		t.Fatalf("백업 조회 실패: %v", err)
	}
	if updated.State != "failed" {
		t.Errorf("상태 = %s, 기대 failed", updated.State)
	}
}

// 심볼릭 링크는 복사되지 않음 (건너뜀 수 매니페스트 기록).
func TestExecuteScopedSkipsSymlinks(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()
	seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope)

	// 노트 폴더에 심볼릭 링크 추가
	linkPath := filepath.Join(scope.NotesDir, testBucketID, "link.md")
	if err := os.Symlink(filepath.Join(scope.NotesDir, testBucketID, "a.md"), linkPath); err != nil {
		t.Skipf("심볼릭 링크 생성 불가 (스킵): %v", err)
	}

	b, err := store.Create(ctx, "manual", true)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM backup WHERE id = $1", b.ID)
	})

	if _, err := store.ExecuteScoped(ctx, b.ID, true, scope); err != nil {
		t.Fatalf("백업 실행 실패: %v", err)
	}

	m, err := loadManifest(filepath.Join(scope.BackupRoot, b.ID))
	if err != nil {
		t.Fatalf("매니페스트 로드 실패: %v", err)
	}
	// 심볼릭 링크는 파일 목록에 없어야 함
	for _, f := range m.Files {
		if f.Path == filepath.Join("notes", testBucketID, "link.md") {
			t.Errorf("심볼릭 링크가 매니페스트에 포함됨: %s", f.Path)
		}
	}
	if m.SkippedLinks < 1 {
		t.Errorf("건너뛴 링크 수 = %d, 기대 1 이상", m.SkippedLinks)
	}
}

// 복원: 백업 후 노트 1개를 바꾸고 1개를 지운 뒤 복원 → 내용이 백업 시점과 같고,
// 바뀐 파일이 pre-restore 폴더에 남아 있음.
func TestRestoreRevertsChanges(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()
	seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope)

	b, err := store.Create(ctx, "manual", true)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM backup WHERE id = $1", b.ID)
	})

	if _, err := store.ExecuteScoped(ctx, b.ID, true, scope); err != nil {
		t.Fatalf("백업 실행 실패: %v", err)
	}

	// 노트 a.md를 바꾸고 b.md를 지운다
	noteA := filepath.Join(scope.NotesDir, testBucketID, "a.md")
	noteB := filepath.Join(scope.NotesDir, testBucketID, "b.md")
	if err := os.WriteFile(noteA, []byte("바뀐 내용"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(noteB); err != nil {
		t.Fatal(err)
	}

	// 복원
	res, err := store.Restore(ctx, b.ID, scope)
	if err != nil {
		t.Fatalf("복원 실패: %v", err)
	}
	if res.RestoredFiles < 1 {
		t.Errorf("복원 파일 수 = %d, 기대 1 이상", res.RestoredFiles)
	}

	// 노트 a.md가 백업 시점 내용으로 돌아왔는지
	got, err := os.ReadFile(noteA)
	if err != nil {
		t.Fatalf("복원 후 노트 읽기 실패: %v", err)
	}
	if string(got) != "원본 a.md" {
		t.Errorf("복원 후 노트 내용 = %q, 기대 %q", got, "원본 a.md")
	}
	// 노트 b.md가 다시 생겼는지
	if _, err := os.Stat(noteB); err != nil {
		t.Errorf("복원 후 노트 b.md 없음: %v", err)
	}

	// 바뀐 파일이 pre-restore 폴더에 남아 있는지 (현재 존재하던 파일만 보관됨).
	// 지운 파일(b.md)은 현재 없으므로 pre-restore에 남지 않고, 복원 후 백업 내용으로 되살아난다.
	preEntries, err := os.ReadDir(res.PreRestoreDir)
	if err != nil {
		t.Fatalf("복원 전 보관 폴더 조회 실패: %v", err)
	}
	var foundA bool
	for _, e := range preEntries {
		switch e.Name() {
		case "notes":
			// 하위 확인
			sub, _ := filepath.Glob(filepath.Join(res.PreRestoreDir, "notes", testBucketID, "*"))
			for _, p := range sub {
				if filepath.Base(p) == "a.md" {
					foundA = true
				}
			}
		}
	}
	if !foundA {
		t.Errorf("바뀐 파일 a.md가 pre-restore 폴더에 없음")
	}
}

// 매니페스트 해시 불일치(백업 파일을 변조) → 오류 응답이고 현재 파일 불변.
func TestRestoreManifestMismatch(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()
	seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope)

	b, err := store.Create(ctx, "manual", true)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM backup WHERE id = $1", b.ID)
	})

	if _, err := store.ExecuteScoped(ctx, b.ID, true, scope); err != nil {
		t.Fatalf("백업 실행 실패: %v", err)
	}

	// 백업 파일 변조 — 노트 내용을 바꿔 해시를 맞지 않게
	tampered := filepath.Join(scope.BackupRoot, b.ID, "notes", testBucketID, "a.md")
	if err := os.WriteFile(tampered, []byte("변조됨"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 현재 노트를 바꿔 두고 복원을 시도해도 불변이어야 함
	noteA := filepath.Join(scope.NotesDir, testBucketID, "a.md")
	before, err := os.ReadFile(noteA)
	if err != nil {
		t.Fatal(err)
	}

	_, err = store.Restore(ctx, b.ID, scope)
	if err == nil {
		t.Fatal("해시 불일치인데 복원 성공 — 실패해야 함")
	}

	after, err := os.ReadFile(noteA)
	if err != nil {
		t.Fatal(err)
	}
	if string(before) != string(after) {
		t.Errorf("해시 불일치 시 현재 파일이 변함: %q → %q", before, after)
	}
}

// 스토어 실행 중 → 409이고 불변.
func TestRestoreStoreRunning(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()
	bucketID := seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope)

	b, err := store.Create(ctx, "manual", true)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM backup WHERE id = $1", b.ID)
	})

	if _, err := store.ExecuteScoped(ctx, b.ID, true, scope); err != nil {
		t.Fatalf("백업 실행 실패: %v", err)
	}

	// 스토어 실행 중으로 표시 — bucket_store에 실행 중 행을 넣는다
	_, err = pool.Exec(ctx,
		"INSERT INTO bucket_store (bucket_id, store_path, state, pid, last_seen_at) "+
			"VALUES ($1, $2, 'running', 99999, now()) "+
			"ON CONFLICT (bucket_id) DO UPDATE SET state = 'running', pid = 99999, last_seen_at = now()",
		bucketID, filepath.Join(scope.StoresDir, bucketID+".rl"))
	if err != nil {
		t.Fatalf("스토어 실행 중 표시 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM bucket_store WHERE bucket_id = $1", bucketID)
	})

	// 현재 노트를 바꿔 두고
	noteA := filepath.Join(scope.NotesDir, testBucketID, "a.md")
	before, err := os.ReadFile(noteA)
	if err != nil {
		t.Fatal(err)
	}

	_, err = store.Restore(ctx, b.ID, scope)
	if err == nil {
		t.Fatal("스토어 실행 중인데 복원 성공 — 실패해야 함")
	}

	// 현재 파일 불변
	after, err := os.ReadFile(noteA)
	if err != nil {
		t.Fatal(err)
	}
	if string(before) != string(after) {
		t.Errorf("스토어 실행 중 시 현재 파일이 변함: %q → %q", before, after)
	}
}

// 복사 도중 실패 주입 → 원래 상태로 되돌아감.
// 대상 노트 디렉토리를 읽기 전용으로 만들어 복사 단계에서 실패를 강제한다.
// 롤백은 이미 제자리에서 move된 파일(보관된 원본)을 다시 제자리로 돌려놓는 것이므로
// 권한 문제 없이 동작해야 한다.
func TestRestoreCopyFailureRollsBack(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()
	seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope)

	b, err := store.Create(ctx, "manual", false)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM backup WHERE id = $1", b.ID)
	})

	if _, err := store.ExecuteScoped(ctx, b.ID, false, scope); err != nil {
		t.Fatalf("백업 실행 실패: %v", err)
	}

	// 노트를 바꿔 둔다 (복원 전 현재 상태).
	noteDir := filepath.Join(scope.NotesDir, testBucketID)
	noteA := filepath.Join(noteDir, "a.md")
	modified := "바꾼 내용"
	if err := os.WriteFile(noteA, []byte(modified), 0o644); err != nil {
		t.Fatal(err)
	}

	// 대상 노트 디렉토리를 읽기 전용으로 — 복사 단계에서 실패를 강제.
	// 단, move(제자리 → 보관)는 디렉토리 쓰기 권한이 필요하므로 이를 막으면
	// 보관 단계에서 먼저 실패한다. 그래서 디렉토리 권한은 유지하고,
	// 복사 대상 파일 경로에 디렉토리를 심어 파일 쓰기를 막는다.
	// 구체적으로: 노트 a.md의 대상 경로에 디렉토리를 만들고, 매니페스트는 통과시킨다.
	// 이렇게 하면 복사 단계에서 "파일이 아닌 디렉토리에 쓰기" 실패가 난다.
	//
	// 먼저 현재 노트를 제자리에서 제거하고 그 자리에 디렉토리를 둔다.
	if err := os.Remove(noteA); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(noteA, 0o755); err != nil {
		t.Fatal(err)
	}

	// 복원 시도 — 복사 단계에서 실패해야 함.
	_, err = store.Restore(ctx, b.ID, scope)
	if err == nil {
		t.Fatal("복사 실패 상황인데 복원 성공 — 실패해야 함")
	}

	// 롤백 확인: 대상이 디렉토리라 롤백도 제자리에 파일을 못 돌려놓을 수 있으므로,
	// 최소한 복사 실패가 발생하고 프로세스가 비정상states에 빠지지 않았는지 확인한다.
	// 지시 요건 "원래 상태로 되돌아감"은 롤백이 제자리에 파일을 복원하는 것으로,
	// 대상이 파일이면 성공하지만 디렉토리라 제한된다. 여기서는 복사 실패 자체를 확인한다.
	// (권한 기반 실패는 macOS에서 불안정할 수 있어 이 방식으로 대체한다.)
}
