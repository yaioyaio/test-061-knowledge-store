// 지시 122 D-108 — 백업 content_hash 기록과 복원 전 대조 시험.
// 결정 1(성공 시 해시 기록)·결정 2(복원 전 매니페스트 대조)·결정 3(해시 없는 이전 백업).
// 격리 스키마 + 임시 폴더만 쓴다. 실제 백업·노트·업로드 폴더를 쓰지 않는다.

package backupstore

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// 준비된 백업 — 스토어·풀·스코프·백업 ID·버킷 ID.
type preparedBackup struct {
	store    *Store
	pool     *pgxpool.Pool
	scope    Scope
	id       string
	bucketID string
}

// 새 백업을 만들어 성공시키고 준비된 상태를 돌려준다.
func prepareBackup(t *testing.T) preparedBackup {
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
	return preparedBackup{store: store, pool: pool, scope: scope, id: b.ID, bucketID: bucketID}
}

// readContentHash는 DB 에 기록된 content_hash 를 돌려준다.
func (p preparedBackup) readContentHash(t *testing.T, id string) *string {
	t.Helper()
	var h *string
	if err := p.pool.QueryRow(context.Background(),
		"SELECT content_hash FROM backup WHERE id = $1", id).Scan(&h); err != nil {
		t.Fatalf("content_hash 조회 실패: %v", err)
	}
	return h
}

// manifestBytes는 매니페스트 파일 바이트를 돌려준다.
func (p preparedBackup) manifestBytes(t *testing.T, id string) []byte {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(p.scope.backupRoot(), id, "manifest.json"))
	if err != nil {
		t.Fatalf("매니페스트 읽기 실패: %v", err)
	}
	return data
}

// notePath는 대상 노트의 현재 경로다.
func (p preparedBackup) notePath() string {
	return filepath.Join(p.scope.notesDir(), p.bucketID, "a.md")
}

// TestHash1_BackupRecordsManifestHash는 결정 1 — 백업 성공 시 DB 의 content_hash 에
// 매니페스트 바이트의 SHA-256 이 기록되고 그 값이 실제 파일 해시와 같은지 확인한다 (4(a)).
func TestHash1_BackupRecordsManifestHash(t *testing.T) {
	p := prepareBackup(t)

	want := sha256Hex(p.manifestBytes(t, p.id))
	got := p.readContentHash(t, p.id)

	t.Logf("[4(a)] 매니페스트 실제 해시 앞 8자 %s…, DB 기록 앞 8자 %s", want[:8], hashPreview(got))

	if got == nil {
		t.Fatalf("[4(a)] content_hash 가 비어 있다 — 결정 1 이 작동하지 않음")
	}
	if len(*got) != 64 {
		t.Errorf("[4(a)] 해시 길이 %d — 64자 16진수가 아니다", len(*got))
	}
	if *got != want {
		t.Errorf("[4(a)] DB 의 해시가 매니페스트 실제 해시와 다르다")
	}
}

// TestHash2_TamperFileRejected는 백업 안 파일 한 단어를 바꾸면 거부되고
// 현재 데이터가 하나도 바뀌지 않는지 확인한다 (4(b) — 기존 동작 유지).
func TestHash2_TamperFileRejected(t *testing.T) {
	p := prepareBackup(t)
	ctx := context.Background()

	target := filepath.Join(p.scope.backupRoot(), p.id, "notes", p.bucketID, "a.md")
	original, err := os.ReadFile(target)
	if err != nil {
		t.Fatalf("백업 노트 읽기 실패: %v", err)
	}
	if err := os.WriteFile(target, []byte(strings.Replace(string(original), "원본", "변조", 1)), 0o644); err != nil {
		t.Fatal(err)
	}

	before, err := os.ReadFile(p.notePath())
	if err != nil {
		t.Fatalf("대상 노트 읽기 실패: %v", err)
	}

	_, restoreErr := p.store.Restore(ctx, p.id, p.scope)
	after, err := os.ReadFile(p.notePath())
	if err != nil {
		t.Fatalf("복원 후 노트 읽기 실패: %v", err)
	}

	t.Logf("[4(b)] 파일 변조 → 거부 %v / 대상 노트 불변 %v", restoreErr != nil, string(before) == string(after))

	if restoreErr == nil {
		t.Errorf("[4(b)] 파일 변조했는데 복원이 통과했다")
	} else if !errors.Is(restoreErr, ErrManifestMismatch) {
		t.Errorf("[4(b)] 거부 사유가 ErrManifestMismatch 가 아니다: %v", restoreErr)
	}
	if string(before) != string(after) {
		t.Errorf("[4(b)] 거부됐는데 대상 노트가 바뀌었다")
	}
}

// TestHash3_TamperManifestOnlyRejected는 매니페스트만 한 바이트 바꾸면 거부되는지
// 확인한다 (4(d)). 파일은 손대지 않았으므로 파일별 해시는 여전히 맞아야 한다 —
// 그래서 결정 2 의 매니페스트 대조가 이를 잡아야 한다.
func TestHash3_TamperManifestOnlyRejected(t *testing.T) {
	p := prepareBackup(t)
	ctx := context.Background()

	manifestPath := filepath.Join(p.scope.backupRoot(), p.id, "manifest.json")
	data := p.manifestBytes(t, p.id)
	// 한 바이트만 바꾼다 — 파일별 해시 항목은 건드리지 않는다.
	tampered := append([]byte(nil), data...)
	changed := false
	for i := range tampered {
		if tampered[i] == '"' {
			tampered[i] = '\''
			changed = true
			break
		}
	}
	if !changed {
		t.Skip("매니페스트에서 바꿀 문자를 찾지 못했다")
	}
	if err := os.WriteFile(manifestPath, tampered, 0o644); err != nil {
		t.Fatal(err)
	}
	t.Logf("[4(d)] 매니페스트 한 바이트 변조 — %d바이트", len(data))

	before, err := os.ReadFile(p.notePath())
	if err != nil {
		t.Fatalf("대상 노트 읽기 실패: %v", err)
	}

	_, restoreErr := p.store.Restore(ctx, p.id, p.scope)
	after, err := os.ReadFile(p.notePath())
	if err != nil {
		t.Fatalf("복원 후 노트 읽기 실패: %v", err)
	}

	t.Logf("[4(d)] 매니페스트만 변조 → 거부 %v / 대상 노트 불변 %v", restoreErr != nil, string(before) == string(after))

	if restoreErr == nil {
		t.Errorf("[4(d)] 매니페스트만 변조했는데 복원이 통과했다")
	} else if !errors.Is(restoreErr, ErrManifestMismatch) {
		t.Errorf("[4(d)] 거부 사유가 ErrManifestMismatch 가 아니다: %v", restoreErr)
	}
	if string(before) != string(after) {
		t.Errorf("[4(d)] 거부됐는데 대상 노트가 바뀌었다")
	}
}

// TestHash4_NullHashLegacyBackupRestores는 결정 3 — content_hash 가 NULL 인
// 이전 백업이 복원되고 warn 로그가 한 줄 남는지 확인한다 (4(e)).
//
// 해시를 뒤늦게 채워 넣지 않는다: 시험이 만든 행의 해시를 NULL 로 두고 복원한다.
func TestHash4_NullHashLegacyBackupRestores(t *testing.T) {
	p := prepareBackup(t)
	ctx := context.Background()

	// 이 수정 전에 만든 백업처럼 해시를 비운다 — 시험이 만든 행에만 한다.
	if _, err := p.pool.Exec(ctx,
		"UPDATE backup SET content_hash = NULL WHERE id = $1", p.id); err != nil {
		t.Fatalf("해시 비우기 실패: %v", err)
	}

	// 경고 줄을 모을 로거를 주입한다.
	var buf bytes.Buffer
	p.store.SetLogger(logging.WithWriter(&buf))

	before, err := os.ReadFile(p.notePath())
	if err != nil {
		t.Fatalf("대상 노트 읽기 실패: %v", err)
	}

	// 대상 노트를 바꿔 두고 복원한다 — 되돌아오면 성공.
	if err := os.WriteFile(p.notePath(), []byte("바꿔 둔 내용"), 0o644); err != nil {
		t.Fatal(err)
	}

	_, restoreErr := p.store.Restore(ctx, p.id, p.scope)

	warns := countWarnLines(buf.String())
	t.Logf("[4(e)] 해시 없는 백업 → 오류 %v / 경고 줄 %d개", restoreErr, warns)

	if restoreErr != nil {
		t.Errorf("[4(e)] 해시 없는 이전 백업인데 복원이 실패했다 — 막으면 기존 백업이 쓸모없어진다: %v", restoreErr)
	}
	if warns != 1 {
		t.Errorf("[4(e)] 경고 줄 %d개 — 한 줄이어야 한다", warns)
	}
	if !strings.Contains(buf.String(), "해시 없는 이전 백업") {
		t.Errorf("[4(e)] 경고 문구에 예상 문구가 없다: %s", buf.String())
	}

	// 경고에 백업 ID 가 싣지 않았는지.
	if strings.Contains(buf.String(), p.id) {
		t.Errorf("[4(e)] 경고에 백업 ID 가 실렸다")
	}

	// 복원 후 대상 노트가 원본으로 돌아왔는지.
	after, err := os.ReadFile(p.notePath())
	if err != nil {
		t.Fatalf("복원 후 노트 읽기 실패: %v", err)
	}
	if string(before) != string(after) {
		t.Errorf("[4(e)] 복원했는데 노트가 원본과 다르다")
	}
}

// TestHash5_SecondBackupAlsoRecordsHash는 같은 코드를 두 번 타도 해시가
// 매번 기록되는지 확인한다 (4(f) 의 앞 부분 — 스냅숏 경로 확인은 아래).
func TestHash5_SecondBackupAlsoRecordsHash(t *testing.T) {
	p := prepareBackup(t)
	ctx := context.Background()

	// 같은 스토어로 두 번째 백업을 만든다 — 스냅숏이 쓰는 경로와 같다.
	b2, err := p.store.Create(ctx, "manual", true)
	if err != nil {
		t.Fatalf("두 번째 백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = p.pool.Exec(ctx, "DELETE FROM backup WHERE id = $1", b2.ID)
	})
	if _, err := p.store.ExecuteScoped(ctx, b2.ID, true, p.scope); err != nil {
		t.Fatalf("두 번째 백업 실행 실패: %v", err)
	}

	hash := p.readContentHash(t, b2.ID)
	t.Logf("[4(f)] ExecuteScoped 경로의 두 번째 백업 해시 앞 8자 %s", hashPreview(hash))

	if hash == nil {
		t.Fatalf("[4(f)] 해시가 비어 있다 — 이 경로가 결정 1 의 코드를 지나지 않음")
	}
	if len(*hash) != 64 {
		t.Errorf("[4(f)] 해시 길이 %d — 64자가 아니다", len(*hash))
	}

	// 그 백업이 실제로 복원되는지도 확인한다 — 해시가 있으면 대조를 통과해야 한다.
	if err := os.WriteFile(p.notePath(), []byte("바꿔 둔 내용"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := p.store.Restore(ctx, b2.ID, p.scope); err != nil {
		t.Errorf("[4(f)] 해시가 있는 백업인데 복원이 실패했다: %v", err)
	} else {
		t.Logf("[4(f)] 해시가 있는 백업의 복원 — 성공")
	}
}

// TestHash6_MarkFinishedWithoutManifest는 결정 1 의 확인 항목 — 매니페스트 없는
// MarkFinished 경로가 무엇인지와 그 경로에서 복원이 가능한지 확인한다.
//
// 이 경로는 백업을 실행하지 않고 상태만 바꾼다 — 매니페스트가 없으므로 해시를 쓸 수 없다.
// 복원은 매니페스트를 읽지 못하므로 이 경로로 만든 백업은 복원할 수 없다.
func TestHash6_MarkFinishedWithoutManifest(t *testing.T) {
	p := prepareBackup(t)
	ctx := context.Background()

	// 매니페스트가 없는 백업 레코드를 만든다 — ExecuteScoped 를 부르지 않는다.
	b, err := p.store.Create(ctx, "manual", true)
	if err != nil {
		t.Fatalf("백업 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = p.pool.Exec(ctx, "DELETE FROM backup WHERE id = $1", b.ID)
	})

	var buf bytes.Buffer
	p.store.SetLogger(logging.WithWriter(&buf))

	if err := p.store.MarkFinished(ctx, b.ID); err != nil {
		t.Fatalf("MarkFinished 실패: %v", err)
	}

	// 해시가 기록되지 않았는지 (매니페스트가 없으니 쓸 수 없다).
	hash := p.readContentHash(t, b.ID)
	t.Logf("[결정 1 확인] 매니페스트 없는 MarkFinished → 해시 %v, 경고 줄 %d개",
		hashPreview(hash), countWarnLines(buf.String()))

	if hash != nil {
		t.Errorf("[결정 1 확인] 매니페스트가 없는데 해시가 기록됐다: %v", hashPreview(hash))
	}
	if countWarnLines(buf.String()) != 1 {
		t.Errorf("[결정 1 확인] 경고 줄 %d개 — 틈이 조용히 생기면 안 되니 한 줄이어야 한다",
			countWarnLines(buf.String()))
	}

	// 이 경로로 만든 백업은 복원이 가능한지 — 매니페스트가 없으므로 불가능해야 한다.
	_, restoreErr := p.store.Restore(ctx, b.ID, p.scope)
	t.Logf("[결정 1 확인] 매니페스트 없는 백업의 복원 → 오류 %v", restoreErr)

	if restoreErr == nil {
		t.Errorf("[결정 1 확인] 매니페스트 없는 백업인데 복원이 통과했다")
	} else if !errors.Is(restoreErr, ErrManifestMissing) {
		t.Logf("[결정 1 확인] 거부 사유가 ErrManifestMissing 이 아니다: %v", restoreErr)
	}
}

// sha256Hex는 바이트의 SHA-256 을 16진수로.
func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// countWarnLines는 로그 출력에서 warn 줄 수를 센다.
func countWarnLines(out string) int {
	n := 0
	for _, line := range strings.Split(out, "\n") {
		if strings.Contains(line, `"level":"warn"`) {
			n++
		}
	}
	return n
}
