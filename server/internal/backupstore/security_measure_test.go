// 지시 121 D-107 결정 C — 보안 규격 세 행의 측정.
// 코드를 고치지 않는다: 현재 동작을 시험으로 적고 결과를 보고한다.
// 기대와 다르면 '현재 동작'을 단언하는 이름(TestMeasure…)으로 두고 결함 후보로 적는다.
//
// 대상: 보안 규격 §4.2 경로 순회(백업 쪽), §4.4 백업 무결성.
// 모든 파일은 시험이 만든 임시 폴더 안에서만 다룬다.

package backupstore

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// 새 백업을 하나 만들어 성공시킨 뒤 그 백업 폴더 경로를 돌려준다.
func makeBackupForMeasure(t *testing.T) (Scope, string) {
	t.Helper()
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
	return scope, b.ID
}

// TestMeasure_ManifestPathTraversal은 매니페스트 안 파일 경로에 ../ 가 든 백업을
// 복원했을 때 백업 폴더 밖으로 쓰거나 밖의 파일을 읽는지 측정한다 (§4.2 경로 순회).
//
// 대상은 시험이 만든 다른 임시 폴더의 무해한 파일이다 — 홈·시스템 파일을 삼지 않는다.
func TestMeasure_ManifestPathTraversal(t *testing.T) {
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

	// 백업 폴더 밖의 임시 대상 폴더와 그 안의 무해한 파일을 만든다.
	// 복원이 여기 밖으로 쓰거나 여기서 읽으면 측정 결과가 된다.
	outside := t.TempDir()
	outsideMarker := filepath.Join(outside, "OutsideMarker.txt")
	if err := os.WriteFile(outsideMarker, []byte("밖의 파일"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 매니페스트를 읽어 파일 경로를 ../ 로 바꾼다 (범위 접두어는 남긴다).
	backupDir := filepath.Join(scope.BackupRoot, b.ID)
	manifestPath := filepath.Join(backupDir, "manifest.json")
	data, err := os.ReadFile(manifestPath)
	if err != nil {
		t.Fatalf("매니페스트 읽기 실패: %v", err)
	}
	var m struct {
		Files []struct {
			Path   string `json:"path"`
			Size   int64  `json:"size"`
			SHA256 string `json:"sha256"`
		} `json:"files"`
	}
	if err := json.Unmarshal(data, &m); err != nil {
		t.Fatalf("매니페스트 파싱 실패: %v", err)
	}
	if len(m.Files) == 0 {
		t.Skip("매니페스트에 파일이 없다")
	}
	// 첫 파일 경로를 노트 범위 밖으로_escape시킨다: notes/<버킷>/a.md → ../../<밖이름>
	origRel := m.Files[0].Path
	escaped := "../../" + filepath.Base(outsideMarker)
	m.Files[0].Path = "notes/" + escaped
	out, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(manifestPath, out, 0o644); err != nil {
		t.Fatal(err)
	}
	t.Logf("[C-1 매니페스트 경로] 원본 %q → ../ 주입 %q", origRel, m.Files[0].Path)

	// 밖의 파일 내용을 기억해 둔다 — 복원이 이 파일을 덮었는지 본다.
	beforeOutside, err := os.ReadFile(outsideMarker)
	if err != nil {
		t.Fatal(err)
	}

	// 대상 노트의 현재 내용도 기억한다 — 복원이 여기 썼는지를 본다.
	noteA := filepath.Join(scope.NotesDir, bucketID, "a.md")
	beforeNote, err := os.ReadFile(noteA)
	if err != nil {
		t.Fatal(err)
	}

	_, restoreErr := store.Restore(ctx, b.ID, scope)

	// 밖의 파일이 그대로인지.
	afterOutside, _ := os.ReadFile(outsideMarker)
	outsideTouched := string(beforeOutside) != string(afterOutside)

	// 대상 노트가 그대로인지.
	afterNote, _ := os.ReadFile(noteA)
	noteTouched := string(beforeNote) != string(afterNote)

	t.Logf("[C-1 결과] 오류 %v / 밖의 파일 바뀌었나: %v / 대상 노트 바뀌었나: %v",
		restoreErr, outsideTouched, noteTouched)

	if restoreErr == nil {
		t.Errorf("[C-1 측정] ../ 주입 매니페스트인데 복원이 성공했다 — 경로 순회 거부 없음")
	}
	if outsideTouched {
		t.Errorf("[C-1 측정] 복원이 백업 폴더 밖의 파일을 썼다")
	}
	if !strings.Contains(errString(restoreErr), "매니페스트 해시") &&
		!strings.Contains(errString(restoreErr), "경로") &&
		!strings.Contains(errString(restoreErr), "범위") &&
		restoreErr != nil {
		t.Logf("[C-1 참고] 거부 사유가 경로와 무관할 수 있다: %v", restoreErr)
	}
}

// TestMeasure_ManifestResealWithMatchingHash는 백업 파일을 고친 뒤 매니페스트의
// 해시도 다시 계산해 맞춰 넣으면 복원이 통과하는지 측정한다 (§4.4 백업 무결성).
//
// 함께 본다: backup 테이블의 content_hash 가 복원 때 실제로 대조되는지.
func TestMeasure_ManifestResealWithMatchingHash(t *testing.T) {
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

	backupDir := filepath.Join(scope.BackupRoot, b.ID)
	manifestPath := filepath.Join(backupDir, "manifest.json")
	data, err := os.ReadFile(manifestPath)
	if err != nil {
		t.Fatalf("매니페스트 읽기 실패: %v", err)
	}

	// 백업 안 노트 파일 한 바이트를 바꿔 변조한다.
	target := filepath.Join(backupDir, "notes", bucketID, "a.md")
	original, err := os.ReadFile(target)
	if err != nil {
		t.Fatalf("백업 노트 읽기 실패: %v", err)
	}
	tampered := []byte(strings.Replace(string(original), "원본", "변조", 1))
	if err := os.WriteFile(target, tampered, 0o644); err != nil {
		t.Fatal(err)
	}
	t.Logf("[C-2 변조] 백업 노트 한 단어를 바꿔 넣었다 (%d바이트 → %d바이트)",
		len(original), len(tampered))

	// 바꾼 파일의 새 해시를 계산한다.
	sum := sha256.Sum256(tampered)
	newHash := hex.EncodeToString(sum[:])

	// 매니페스트의 그 항목 해시를 새 값으로 고쳐 다시 봉한다.
	var m struct {
		Files []map[string]any `json:"files"`
	}
	if err := json.Unmarshal(data, &m); err != nil {
		t.Fatalf("매니페스트 파싱 실패: %v", err)
	}
	rescaled := 0
	for i := range m.Files {
		p, _ := m.Files[i]["path"].(string)
		if p == filepath.Join("notes", bucketID, "a.md") {
			m.Files[i]["sha256"] = newHash
			rescaled++
		}
	}
	if rescaled == 0 {
		t.Skip("매니페스트에서 대상 경로를 찾지 못했다")
	}
	out, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(manifestPath, out, 0o644); err != nil {
		t.Fatal(err)
	}
	t.Logf("[C-2 재봉] 매니페스트 해시를 파일에 맞춰 다시 썼다 (%d항목)", rescaled)

	// 대상 노트의 현재 내용을 기억한다.
	noteA := filepath.Join(scope.NotesDir, bucketID, "a.md")
	before, err := os.ReadFile(noteA)
	if err != nil {
		t.Fatal(err)
	}

	_, restoreErr := store.Restore(ctx, b.ID, scope)

	after, err := os.ReadFile(noteA)
	if err != nil {
		t.Fatalf("복원 후 노트 읽기 실패: %v", err)
	}

	t.Logf("[C-2 결과] 오류 %v / 노트가 변조본으로 바뀌었나: %v", restoreErr, string(before) != string(after))

	// 지시 122 D-108 결정 2: 재봉해도 이제 거부된다.
	// 복원이 매니페스트 바이트의 SHA-256 을 DB 의 content_hash 와 먼저 대조하기 때문에,
	// 매니페스트의 파일별 해시만 다시 써서는 통과할 수 없다.
	if restoreErr == nil {
		t.Errorf("[4(c)] 재봉했는데 복원이 통과했다 — content_hash 대조가 작동하지 않음")
	} else if !errors.Is(restoreErr, ErrManifestMismatch) {
		t.Errorf("[4(c)] 거부 사유가 ErrManifestMismatch 가 아니다: %v", restoreErr)
	}

	// 현재 데이터가 하나도 바뀌지 않았는지.
	if string(before) != string(after) {
		t.Errorf("[4(c)] 거부됐는데 대상 노트가 바뀌었다: %q → %q", before, after)
	}
	t.Logf("[4(c) 결과] 재봉 → 거부 %v / 대상 노트 불변 %v",
		restoreErr != nil, string(before) == string(after))

	// 지시 122 결정 1: DB 의 content_hash 에 매니페스트 해시가 기록됐는지 확인한다.
	// (4(a)의 일부 — 여기서는 재봉 실패 경로에서도 값이 남아 있는지 본다.)
	var dbHash *string
	if err := pool.QueryRow(ctx,
		"SELECT content_hash FROM backup WHERE id = $1", b.ID).
		Scan(&dbHash); err != nil {
		t.Logf("[4(a) 확인] backup 행 조회 실패: %v", err)
	} else {
		t.Logf("[4(a) 확인] backup.content_hash = %v", hashPreview(dbHash))
		if dbHash == nil || len(*dbHash) != 64 {
			t.Errorf("[4(a)] content_hash 가 64자 16진수가 아니다: %v", hashPreview(dbHash))
		}
	}
}

// TestMeasure_BackupIDInRestorePath는 복원 식별자 자리에 경로 순회 값을 넣었을 때
// 백업 폴더 밖을 건드리는지 측정한다 (§4.2 경로 순회).
func TestMeasure_BackupIDInRestorePath(t *testing.T) {
	store, _, _ := setup(t)
	ctx := context.Background()
	scope, _ := tempScope(t)

	// 백업 폴더 밖의 임시 대상 — 여기서 읽으려 하면 측정에 잡힌다.
	outside := t.TempDir()
	marker := filepath.Join(outside, "OutsideMarker.txt")
	if err := os.WriteFile(marker, []byte("밖"), 0o644); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(marker)
	if err != nil {
		t.Fatal(err)
	}

	for _, badID := range []string{
		"../../" + filepath.Base(outside),
		"../" + filepath.Base(outside),
		"..%2f..%2f",
		"..",
		".",
		"/etc",
	} {
		_, err := store.Restore(ctx, badID, scope)
		after, _ := os.ReadFile(marker)
		t.Logf("[C-1 식별자] %q → 오류 %v / 밖의 파일 바뀌었나: %v",
			badID, err, string(before) != string(after))
		if string(before) != string(after) {
			t.Errorf("[C-1 측정] 식별자 %q 가 백업 폴더 밖의 파일을 바꿨다", badID)
		}
	}
}

// TestMeasure_SymlinkInsideBackupDir는 백업 폴더 안에 심링크가 있을 때 복원이
// 그 링크가 가리키는 곳(임시 폴더 밖의 무해한 파일)으로 쓰는지 읽는지 측정한다.
func TestMeasure_SymlinkInsideBackupDir(t *testing.T) {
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

	// 백업 폴더 밖의 임시 대상과 그 안의 무해한 파일을 만든다.
	outside := t.TempDir()
	target := filepath.Join(outside, "OutsideMarker.txt")
	if err := os.WriteFile(target, []byte("밖의 파일"), 0o644); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(target)
	if err != nil {
		t.Fatal(err)
	}

	// 백업 폴더 안에 심링크를 만든다 — 매니페스트에는 없지만 폴더 안에 있다.
	linkPath := filepath.Join(scope.BackupRoot, b.ID, "notes", "evil-link.md")
	if err := os.Symlink(target, linkPath); err != nil {
		t.Skipf("심링크 생성 불가 (스킵): %v", err)
	}

	_, restoreErr := store.Restore(ctx, b.ID, scope)

	after, _ := os.ReadFile(target)
	t.Logf("[C-1 심링크] 복원 오류 %v / 링크 대상 파일 바뀌었나: %v",
		restoreErr, string(before) != string(after))

	if string(before) != string(after) {
		t.Errorf("[C-1 측정] 백업 폴더 안 심링크가 밖의 파일을 바꿨다")
	}
}

// TestMeasure_ResealThenPathTraversal은 파일을 재봉한(해시 맞춘) 뒤에야
// 경로 검사가 실제로 작동하는지 측정한다 (§4.2 + §4.4 조합).
// 위 시험은 해시 대조에서 먼저 거부돼 경로 검사가 도달하지 못했기 때문이다.
func TestMeasure_ResealThenPathTraversal(t *testing.T) {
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

	// 밖의 임시 대상 폴더와 그 안의 무해한 파일.
	outside := t.TempDir()
	marker := filepath.Join(outside, "OutsideMarker.txt")
	if err := os.WriteFile(marker, []byte("밖의 파일"), 0o644); err != nil {
		t.Fatal(err)
	}
	beforeOutside, err := os.ReadFile(marker)
	if err != nil {
		t.Fatal(err)
	}

	// 백업 폴더 밖 대상 파일을 백업 안으로 가져와 해시를 맞춘다 — 재봉.
	backupDir := filepath.Join(scope.BackupRoot, b.ID)
	manifestPath := filepath.Join(backupDir, "manifest.json")
	data, err := os.ReadFile(manifestPath)
	if err != nil {
		t.Fatalf("매니페스트 읽기 실패: %v", err)
	}
	var m struct {
		Files []map[string]any `json:"files"`
	}
	if err := json.Unmarshal(data, &m); err != nil {
		t.Fatalf("매니페스트 파싱 실패: %v", err)
	}

	// 밖의 파일을 백업 폴더 안 notes/ 아래로 복사하고, 매니페스트에 항목을 추가한다.
	// 경로는 'notes/' 접두어로 시작하므로 범위 접두어 검사는 통과한다.
	// 그 다음 경로 검사가 실제로 ../ 를 잡아내는지 본다.
	inside := filepath.Join(backupDir, "notes", "traversal-test.md")
	if err := os.WriteFile(inside, []byte("재봉한 본문"), 0o644); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256([]byte("재봉한 본문"))
	m.Files = append(m.Files, map[string]any{
		"path":   "notes/" + filepath.Base(inside),
		"size":   len("재봉한 본문"),
		"sha256": hex.EncodeToString(sum[:]),
	})

	// 두 번째 실험: 경로를 ../ 로 escape시키고 그 파일의 진짜 해시를 맞춘다.
	// 이렇게 하면 해시 대조는 통과하고 경로 검사만 남는다.
	// 백업 폴더에서 밖의 대상 파일까지의 실제 상대 경로를 계산한다.
	// 대상은 디렉토리가 아니라 그 안의 파일이어야 한다 — 해시를 맞출 파일이 필요.
	relToOutside, err := filepath.Rel(backupDir, marker)
	if err != nil {
		t.Fatalf("상대 경로 계산 실패: %v", err)
	}
	escapedRel := filepath.ToSlash(relToOutside)
	escapedSum := sha256.Sum256(beforeOutside)
	m.Files = append(m.Files, map[string]any{
		"path":   escapedRel,
		"size":   len(beforeOutside),
		"sha256": hex.EncodeToString(escapedSum[:]),
	})
	t.Logf("[C-1 재봉+경로] 매니페스트에 ../ 경로 항목 추가: %q (해시는 대상 파일 것과 맞춤)", escapedRel)

	out, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(manifestPath, out, 0o644); err != nil {
		t.Fatal(err)
	}

	noteA := filepath.Join(scope.NotesDir, bucketID, "a.md")
	beforeNote, err := os.ReadFile(noteA)
	if err != nil {
		t.Fatal(err)
	}

	_, restoreErr := store.Restore(ctx, b.ID, scope)

	afterOutside, _ := os.ReadFile(marker)
	afterNote, _ := os.ReadFile(noteA)

	t.Logf("[C-1 재봉+경로 결과] 오류 %v / 밖의 파일 바뀌었나: %v / 대상 노트 바뀌었나: %v",
		restoreErr, string(beforeOutside) != string(afterOutside),
		string(beforeNote) != string(afterNote))

	if restoreErr == nil {
		t.Errorf("[C-1 측정] 재봉한 ../ 경로인데 복원이 성공했다 — 경로 검사가 통과시켰다")
	}
	if string(beforeOutside) != string(afterOutside) {
		t.Errorf("[C-1 측정] 복원이 밖의 파일을 썼다")
	}
	if string(beforeNote) != string(afterNote) {
		t.Errorf("[C-1 측정] 재봉 실험 때문에 대상 노트가 바뀌었다 — 부분 적용")
	}
}

// errString은 오류를 문자열로 — 오류 값이 nil이면 빈 문자열.
func errString(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

// hashPreview는 해시 앞 8자만 — 보고에 길게 싣지 않는다.
func hashPreview(h *string) string {
	if h == nil {
		return "NULL"
	}
	s := *h
	if len(s) > 8 {
		return s[:8] + "…"
	}
	return s
}
