// 지시 27 — 백업 범위(Scope)와 복원(Restore) 테스트.
// 임시 폴더만 사용 — 실제 작업 폴더(backups·stores·notes·uploads)를 건드리지 않는다.
// 테스트 DB는 로컬 PG 5433 knowledge_studio — 접속 문자열은 보고·로그에 싣지 않는다.
// 격리(지시 54 U1): 활성 버킷은 매 실행 고유 ULID로 만들고 t.Cleanup으로 지운다 —
// 개발 DB 기존 행을 지우거나 이름이 고정된 버킷을 남기지 않는다.

package backupstore

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// 지시 54 U1: 테스트 버킷은 매 실행 고유 ULID로 만든다 (스키마 CHECK 통과: bkt- + 26자).

// 임시 스코프 폴더를 만들어 Scope로 반환한다.
func tempScope(t *testing.T) (Scope, string) {
	t.Helper()
	tmp := t.TempDir()
	scope := Scope{
		BackupRoot: filepath.Join(tmp, "backups"),
		StoresDir:  filepath.Join(tmp, "stores"),
		NotesDir:   filepath.Join(tmp, "notes"),
		UploadsDir: filepath.Join(tmp, "uploads"),
		LinksDir:   filepath.Join(tmp, "links"),
	}
	for _, d := range []string{scope.BackupRoot, scope.StoresDir, scope.NotesDir, scope.UploadsDir, scope.LinksDir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatalf("임시 폴더 생성 실패: %v", err)
		}
	}
	return scope, tmp
}

// 백업에 담을 노트·업로드·스토어 파일을 준비한다.
// 지시 54 U1: 버킷 ID는 인자로 받는다 (매 실행 고유).
func seedBackupSource(t *testing.T, scope Scope, bucketID string) {
	t.Helper()
	// 노트 2개 (테스트 버킷 폴더 아래)
	for _, name := range []string{"a.md", "b.md"} {
		dir := filepath.Join(scope.NotesDir, bucketID)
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
	if err := os.WriteFile(filepath.Join(sdir, bucketID+".rl"), []byte("스토어 본문"), 0o644); err != nil {
		t.Fatal(err)
	}
}

// 활성 테스트 버킷을 만들고 ID를 반환한다 (정리는 호출자가 t.Cleanup으로).
// 버킷 ID 형식: bkt- + Crockford Base32 26자 (스키마 CHECK 제약).
// 지시 54 U1: 매 실행 고유 ULID + t.Cleanup 정리 — 개발 DB 기존 행을 지우지 않는다.
func seedActiveBucket(t *testing.T, pool *pgxpool.Pool) string {
	t.Helper()
	ctx := context.Background()
	var wsID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}
	bucketID := ulid.Prefix("bkt", ulid.New())
	_, err := pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, state, sort_order) VALUES ($1, $2, $3, 'active', 902)",
		bucketID, wsID, "소스 테스트 "+bucketID)
	if err != nil {
		t.Fatalf("버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bucketID)
	})
	return bucketID
}

// 백업 범위 확인 — 노트 2개·업로드 1개·스토어 파일 → 매니페스트 항목 수와 해시 일치,
// 상태 succeeded, 크기 합계.
func TestExecuteScopedBackupAll(t *testing.T) {
	store, pool, _ := setup(t)
	ctx := context.Background()
	bucketID := seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope, bucketID)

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
	store, pool, _ := setup(t)
	ctx := context.Background()
	bucketID := seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope, bucketID)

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
	store, pool, _ := setup(t)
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
	store, pool, _ := setup(t)
	ctx := context.Background()
	bucketID := seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope, bucketID)

	// 노트 폴더에 심볼릭 링크 추가
	linkPath := filepath.Join(scope.NotesDir, bucketID, "link.md")
	if err := os.Symlink(filepath.Join(scope.NotesDir, bucketID, "a.md"), linkPath); err != nil {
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
		if f.Path == filepath.Join("notes", bucketID, "link.md") {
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
	store, pool, _ := setup(t)
	ctx := context.Background()
	bucketID := seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope, bucketID)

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
	noteA := filepath.Join(scope.NotesDir, bucketID, "a.md")
	noteB := filepath.Join(scope.NotesDir, bucketID, "b.md")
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
			sub, _ := filepath.Glob(filepath.Join(res.PreRestoreDir, "notes", bucketID, "*"))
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
	store, pool, _ := setup(t)
	ctx := context.Background()
	bucketID := seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope, bucketID)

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
	tampered := filepath.Join(scope.BackupRoot, b.ID, "notes", bucketID, "a.md")
	if err := os.WriteFile(tampered, []byte("변조됨"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 현재 노트를 바꿔 두고 복원을 시도해도 불변이어야 함
	noteA := filepath.Join(scope.NotesDir, bucketID, "a.md")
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
	store, pool, _ := setup(t)
	ctx := context.Background()
	bucketID := seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope, bucketID)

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
	noteA := filepath.Join(scope.NotesDir, bucketID, "a.md")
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

// 지시 30(B) — 복사 실패 주입 방식의 롤백 완전 검증.
// 지시 27 의 TestRestoreCopyFailureRollsBack 은 대상 경로에 디렉토리를 심어
// 실패를 만들기 때문에 '실패 뒤 원래 파일이 제자리에 그대로 돌아왔는가'를
// 완전히 확인하지 못한다. 여기서는 복사 함수를 주입해 특정 파일에서 실패시키고
// 세 파일 모두 복원 전 내용·해시로 돌아왔는지 확인한다.
// 시드 백업 소스는 노트 2개(a.md·b.md) + 업로드 1개(doc.pdf) = 매니페스트 3개 파일.

// 첫 번째 파일 복사 실패 → 롤백 완료.
func TestRestoreRollbackFirstFileFailure(t *testing.T) {
	runRollbackScenario(t, 0)
}

// 두 번째 파일 복사 실패 → 롤백 완료.
func TestRestoreRollbackSecondFileFailure(t *testing.T) {
	runRollbackScenario(t, 1)
}

// 마지막 파일 복사 실패 → 롤백 완료.
func TestRestoreRollbackLastFileFailure(t *testing.T) {
	runRollbackScenario(t, 2)
}

// 시나리오 공통: 매니페스트 3개 파일 중 failIndex 번째 복사에서 실패를 주입하고,
// 세 파일 모두 복원 전 내용·해시로 돌아왔는지, pre-restore 폴더가 비었는지 확인한다.
func runRollbackScenario(t *testing.T, failIndex int) {
	t.Helper()
	store, pool, _ := setup(t)
	ctx := context.Background()
	bucketID := seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope, bucketID)

	b, err := store.Create(ctx, "manual", false)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM backup WHERE id = $1", b.ID) })

	if _, err := store.ExecuteScoped(ctx, b.ID, false, scope); err != nil {
		t.Fatalf("백업 실행 실패: %v", err)
	}

	// 백업 매니페스트의 파일 순서 = 복사 호출 순서.
	backupDir := filepath.Join(scope.backupRoot(), b.ID)
	m, err := loadManifest(backupDir)
	if err != nil {
		t.Fatalf("매니페스트 읽기 실패: %v", err)
	}
	if len(m.Files) != 3 {
		t.Fatalf("백업 파일 수 = %d, 기대 3", len(m.Files))
	}

	// 복원 전 현재 상태: 세 파일 모두 내용을 바꿔 두고 해시를 기록한다.
	beforeSum := map[string]string{}
	destOf := func(rel string) string {
		const notesPfx = "notes" + string(filepath.Separator)
		const uploadsPfx = "uploads" + string(filepath.Separator)
		switch {
		case strings.HasPrefix(rel, notesPfx):
			return filepath.Join(scope.notesDir(), strings.TrimPrefix(rel, notesPfx))
		case strings.HasPrefix(rel, uploadsPfx):
			return filepath.Join(scope.uploadsDir(), strings.TrimPrefix(rel, uploadsPfx))
		default:
			t.Fatalf("예상치 못한 매니페스트 경로: %s", rel)
			return ""
		}
	}
	for _, f := range m.Files {
		dest := destOf(f.Path)
		if err := os.WriteFile(dest, []byte("바꾼 내용 "+f.Path), 0o644); err != nil {
			t.Fatal(err)
		}
		sum, _, err := hashFile(dest)
		if err != nil {
			t.Fatalf("복원 전 해시 계산 실패: %v", err)
		}
		beforeSum[f.Path] = sum
	}

	// 지정한 인덱스의 파일 복사에서 실패 주입 (카운터는 매니페스트 순서와 일치).
	count := 0
	store.copyFn = func(src, dst string) (int64, string, error) {
		count++
		if count == failIndex+1 {
			return 0, "", errors.New("주입된 복사 실패")
		}
		return copyFileWithHash(src, dst)
	}

	if _, err := store.Restore(ctx, b.ID, scope); err == nil {
		t.Fatal("복사 실패 주입인데 복원 성공 — 실패해야 함")
	}

	// 세 파일 모두 복원 전 내용·해시와 같은지 (되돌리기가 전부 완료됐는지).
	for _, f := range m.Files {
		dest := destOf(f.Path)
		sum, _, err := hashFile(dest)
		if err != nil {
			t.Errorf("롤백 후 해시 계산 실패 (%s): %v", f.Path, err)
			continue
		}
		if sum != beforeSum[f.Path] {
			t.Errorf("롤백 후 파일이 복원 전과 다름 (%s): 해시 %s ≠ %s", f.Path, sum, beforeSum[f.Path])
		}
	}

	// pre-restore 폴더: 되돌림이 완료됐으면 안의 파일이 없어야 한다.
	// (폴더 자체는 남을 수 있다 — 문서 규칙: 롤백은 보관 파일을 제자리로 돌려놓는다.)
	entries, err := os.ReadDir(backupDir)
	if err != nil {
		t.Fatalf("백업 폴더 읽기 실패: %v", err)
	}
	for _, e := range entries {
		if !e.IsDir() || !strings.HasPrefix(e.Name(), "pre-restore-") {
			continue
		}
		preDir := filepath.Join(backupDir, e.Name())
		var remain []string
		_ = filepath.WalkDir(preDir, func(p string, d fs.DirEntry, err error) error {
			if err == nil && !d.IsDir() {
				remain = append(remain, p)
			}
			return nil
		})
		if len(remain) > 0 {
			t.Errorf("롤백 완료 후에도 pre-restore 폴더에 파일이 남음 (%s): %v", e.Name(), remain)
		}
	}
}

// 지시 36 A4 — 백업에 링크 기록 파일이 포함되고 복원 시 함께 복원되는지 검증한다.
// 시나리오: 백업 → 링크 추가 → 복원 → 추가한 링크가 사라진다 (백업 시점 상태로 되돌아감).
func TestBackupRestoreLinkRecords(t *testing.T) {
	store, pool, _ := setup(t)
	ctx := context.Background()
	bucketID := seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	seedBackupSource(t, scope, bucketID)

	// 링크 기록 파일 시드 — 링크 디렉토리에 한 줄.
	if err := os.MkdirAll(scope.LinksDir, 0o755); err != nil {
		t.Fatalf("링크 디렉토리 생성 실패: %v", err)
	}
	linkFile := filepath.Join(scope.LinksDir, bucketID+".md")
	initial := "- 링크: ws1:test:n1 → ws1:test:n2 (REFERENCES) [2026-12-28T00:00:00Z] — 초기 링크\n"
	if err := os.WriteFile(linkFile, []byte(initial), 0o644); err != nil {
		t.Fatalf("링크 시드 쓰기 실패: %v", err)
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

	// 매니페스트에 links/ 항목이 있어야 한다.
	m, err := loadManifest(filepath.Join(scope.BackupRoot, b.ID))
	if err != nil {
		t.Fatalf("매니페스트 로드 실패: %v", err)
	}
	var hasLinks bool
	for _, f := range m.Files {
		if strings.HasPrefix(f.Path, "links"+string(filepath.Separator)) {
			hasLinks = true
		}
	}
	if !hasLinks {
		t.Errorf("매니페스트에 links/ 항목 없음 — 지시 36 A4 위반: %+v", m.Files)
	}

	// 백업 후 링크를 추가한다 (덧붙이기).
	extra := "- 링크: ws1:test:n2 → ws1:test:n3 (DECIDES) [2026-12-28T01:00:00Z] — 추가 링크\n"
	f, err := os.OpenFile(linkFile, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatalf("링크 파일 열기 실패: %v", err)
	}
	if _, err := f.WriteString(extra); err != nil {
		_ = f.Close()
		t.Fatalf("링크 추가 실패: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatalf("링크 파일 닫기 실패: %v", err)
	}

	// 복원 — 백업 시점(초기 링크만)으로 되돌아가야 한다.
	if _, err := store.Restore(ctx, b.ID, scope); err != nil {
		t.Fatalf("복원 실패: %v", err)
	}
	got, err := os.ReadFile(linkFile)
	if err != nil {
		t.Fatalf("복원 후 링크 파일 읽기 실패: %v", err)
	}
	if string(got) != initial {
		t.Errorf("복원 후 링크 내용 = %q, 기대 초기 내용 %q (추가 링크가 사라져야 함)", got, initial)
	}
}

// 지시 481 (라): 그래프 백업은 버킷당 한 파일 — stray.rl·다른 버킷 파일은 안 담는다.
func TestExecuteScopedGraphOnePerBucket(t *testing.T) {
	store, pool, _ := setup(t)
	ctx := context.Background()
	b1 := seedActiveBucket(t, pool)
	b2 := seedActiveBucket(t, pool)

	scope, _ := tempScope(t)
	for _, bkt := range []string{b1, b2} {
		if err := os.WriteFile(filepath.Join(scope.StoresDir, bkt+".rl"), []byte("스토어 "+bkt), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(scope.StoresDir, "stray.rl"), []byte("남의 파일"), 0o644); err != nil {
		t.Fatal(err)
	}
	b, err := store.Create(ctx, "manual", true)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM backup WHERE id = $1", b.ID) })
	if _, err := store.ExecuteScoped(ctx, b.ID, true, scope); err != nil {
		t.Fatalf("백업 실행 실패: %v", err)
	}
	m, err := loadManifest(filepath.Join(scope.BackupRoot, b.ID))
	if err != nil {
		t.Fatalf("매니페스트 로드 실패: %v", err)
	}
	var graphPaths []string
	for _, f := range m.Files {
		if strings.HasPrefix(f.Path, "graph"+string(filepath.Separator)) {
			graphPaths = append(graphPaths, f.Path)
		}
	}
	if len(graphPaths) != 2 {
		t.Fatalf("graph/ 경로 = %v, 기대 2개", graphPaths)
	}
	want := map[string]bool{"graph/" + b1 + ".rl": true, "graph/" + b2 + ".rl": true}
	for _, p := range graphPaths {
		if !want[p] {
			t.Errorf("graph 경로 %q가 기대와 다름", p)
		}
	}
	for _, p := range graphPaths {
		if p == "graph/stray.rl" {
			t.Error("stray.rl이 백업에 담김")
		}
	}
}

// 지시 481 (마): 매니페스트에 같은 경로가 두 번이면 복원이 첫 항목만으로 성공한다.
func TestRestoreToleratesDuplicateManifestPaths(t *testing.T) {
	store, pool, _ := setup(t)
	ctx := context.Background()
	bucketID := seedActiveBucket(t, pool)
	scope, _ := tempScope(t)
	seedBackupSource(t, scope, bucketID)
	b, err := store.Create(ctx, "manual", true)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM backup WHERE id = $1", b.ID) })
	if _, err := store.ExecuteScoped(ctx, b.ID, true, scope); err != nil {
		t.Fatalf("백업 실행 실패: %v", err)
	}
	manifestPath := filepath.Join(scope.BackupRoot, b.ID, "manifest.json")
	var raw map[string]any
	data, err := os.ReadFile(manifestPath)
	if err != nil {
		t.Fatalf("매니페스트 읽기 실패: %v", err)
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		t.Fatalf("매니페스트 파싱 실패: %v", err)
	}
	files, ok := raw["files"].([]any)
	if !ok || len(files) == 0 {
		t.Fatal("files 배열이 비어 있음")
	}
	raw["files"] = append(files, files[0])
	out, err := json.Marshal(raw)
	if err != nil {
		t.Fatalf("매니페스트 다시 쓰기 실패: %v", err)
	}
	if err := os.WriteFile(manifestPath, out, 0o644); err != nil {
		t.Fatalf("매니페스트 다시 쓰기 실패: %v", err)
	}
	// 다시 쓴 매니페스트의 해시는 DB와 어긋나므로 해시 없는 이전 백업 경로로 보낸다.
	if _, err := pool.Exec(ctx, "UPDATE backup SET content_hash = NULL WHERE id = $1", b.ID); err != nil {
		t.Fatalf("content_hash 비우기 실패: %v", err)
	}
	if _, err := store.Restore(ctx, b.ID, scope); err != nil {
		t.Fatalf("중복 경로 복원 실패: %v", err)
	}
}
