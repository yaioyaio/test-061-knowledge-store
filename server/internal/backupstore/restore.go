// 지시 27 — 백업 범위(Scope)와 복원(Restore) 구현.
// D-10: 백업 = ① 그래프 스토어 파일(includesGraph 시) ② 원본 노트 폴더 ③ 업로드 폴더.
// D-11: 복원 = 백업 폴더 내용을 제자리로 되돌린다. 현재 파일은 지우지 않고
//
//	pre-restore-{시각}/ 보관 폴더로 옮긴 뒤 복사하고, 실패하면 되돌린다.
//
// 복사·복원은 Go 표준 라이브러리만 쓴다 (cp·rsync 금지).
// 심볼릭 링크는 따라가지 않고 건너뛴다. 루트 밖 경로는 거부한다.

package backupstore

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// 복원·매니페스트 오류 (지시 27 D-11).
var (
	// ErrManifestMissing은 백업 폴더에 매니페스트가 없을 때.
	ErrManifestMissing = errors.New("backupstore: 매니페스트 없음")
	// ErrManifestMismatch는 매니페스트 해시가 맞지 않는 파일이 있을 때.
	ErrManifestMismatch = errors.New("backupstore: 매니페스트 해시 불일치")
	// ErrStoreRunning은 대상 스토어가 실행 중일 때 — 복원 거부 (자동으로 멈추지 않는다).
	ErrStoreRunning = errors.New("backupstore: 대상 스토어 실행 중")
	// ErrNothingToBackup은 담을 것이 하나도 없을 때.
	ErrNothingToBackup = errors.New("backupstore: 담을 것이 없음")
	// ErrPathOutside는 경로가 정해진 루트 밖일 때.
	ErrPathOutside = errors.New("backupstore: 경로가 루트 밖")
)

// 백업 범위 경로 (지시 27 D-10) — 핸들러·테스트가 주입한다.
// 비어 있으면 기본값을 쓴다.
type Scope struct {
	// BackupRoot는 백업 루트 (기본 "backups").
	BackupRoot string
	// StoresDir는 그래프 스토어 루트 (기본 "stores").
	StoresDir string
	// NotesDir는 원본 노트 루트 (기본 "ws-local/notes").
	NotesDir string
	// UploadsDir는 업로드 루트 (기본 "uploads").
	UploadsDir string
	// LinksDir는 링크 기록 파일 루트 (기본 "ws-local/links", 지시 36 A4).
	LinksDir string
}

func (s Scope) backupRoot() string {
	if s.BackupRoot == "" {
		return "backups"
	}
	return s.BackupRoot
}

func (s Scope) storesDir() string {
	if s.StoresDir == "" {
		return "stores"
	}
	return s.StoresDir
}

func (s Scope) notesDir() string {
	if s.NotesDir == "" {
		return "ws-local/notes"
	}
	return s.NotesDir
}

func (s Scope) uploadsDir() string {
	if s.UploadsDir == "" {
		return "uploads"
	}
	return s.UploadsDir
}

func (s Scope) linksDir() string {
	if s.LinksDir == "" {
		return "ws-local/links"
	}
	return s.LinksDir
}

// LinksDirPath는 링크 기록 파일 루트 경로다 (지시 36 A5 — 실행기에서 사용).
func (s Scope) LinksDirPath() string {
	return s.linksDir()
}

// 매니페스트 항목 — 파일 상대경로·크기·SHA-256.
type manifestFile struct {
	Path   string `json:"path"` // 백업 폴더 기준 상대경로 (예: "notes/bkt-x/note.md")
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

// 매니페스트 — backups/{id}/manifest.json.
type manifest struct {
	CreatedAt     string         `json:"createdAt"`
	IncludesGraph bool           `json:"includesGraph"`
	SkippedLinks  int            `json:"skippedLinks"`
	TotalBytes    int64          `json:"totalBytes"`
	Files         []manifestFile `json:"files"`
}

// RestoreResult는 복원 결과 요약이다.
type RestoreResult struct {
	// RestoredFiles는 복원된 파일 수.
	RestoredFiles int
	// PreRestoreDir는 복원 전 보관 폴더 상대경로.
	PreRestoreDir string
	// RelPaths는 복원된 파일의 백업 기준 상대경로 목록 (위키 트리거용).
	RelPaths []string
}

// ── 경로 안전 (지시 27 항목 3) ────────────────────────────────────────────

// underRoot는 path가 root의 realpath 아래인지 확인한다.
// path가 아직 없으면 가장 가까운 조상까지 올라가 확인한다.
func underRoot(path, root string) (bool, error) {
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return false, err
	}
	realRoot, err := filepath.EvalSymlinks(absRoot)
	if err != nil {
		return false, err
	}
	cur := path
	for {
		abs, err := filepath.Abs(cur)
		if err != nil {
			return false, err
		}
		real, err := filepath.EvalSymlinks(abs)
		if err == nil {
			return real == realRoot || strings.HasPrefix(real, realRoot+string(filepath.Separator)), nil
		}
		parent := filepath.Dir(abs)
		if parent == abs {
			return false, nil // 루트까지 없으면 밖
		}
		cur = parent
	}
}

// ── 트리 복사 (지시 27 항목 2·3) ─────────────────────────────────────────

// copyTreeOptions는 트리 복사 옵션이다.
type copyTreeOptions struct {
	// onFile은 복사된 파일마다 호출된다 — 매니페스트 기록용.
	onFile func(relPath string, size int64, sum string)
}

// copyTree는 root 아래 일반 파일만 dest 아래로 복사한다.
// 심볼릭 링크는 따라가지 않고 건너뛴다(건너뛴 수 반환).
// root 밖 경로나 심볼릭 링크 가리는 파일은 거부한다.
func copyTree(root, dest string, opts copyTreeOptions) (skipped int, err error) {
	if _, err := filepath.EvalSymlinks(root); err != nil {
		return 0, fmt.Errorf("루트 확인 실패: %w", err)
	}
	// 대상 폴더를 먼저 생성 — 대상 경로 검사와 복사가 존재하는 경로를 전제로 한다.
	if err := os.MkdirAll(dest, 0o755); err != nil {
		return 0, fmt.Errorf("대상 폴더 생성 실패: %w", err)
	}

	err = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		// 심볼릭 링크는 따라가지 않고 건너뛴다.
		if d.Type()&fs.ModeSymlink != 0 {
			skipped++
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			return nil
		}
		if !d.Type().IsRegular() {
			skipped++
			return nil
		}

		// 경로 안전: 원본이 루트 아래인지 realpath로 확인.
		ok, err := underRoot(path, root)
		if err != nil {
			return err
		}
		if !ok {
			return fmt.Errorf("%w: %s", ErrPathOutside, path)
		}

		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		target := filepath.Join(dest, rel)

		// 경로 안전: 대상이 dest 아래인지 확인 (dest는 이미 검증됨).
		ok, err = underRoot(target, dest)
		if err != nil {
			return err
		}
		if !ok {
			return fmt.Errorf("%w: %s", ErrPathOutside, target)
		}

		size, sum, err := copyFileWithHash(path, target)
		if err != nil {
			return err
		}
		if opts.onFile != nil {
			opts.onFile(rel, size, sum)
		}
		return nil
	})
	if err != nil {
		return skipped, err
	}
	return skipped, nil
}

// copyFileWithHash는 src를 dst로 복사하고 크기와 SHA-256을 반환한다.
func copyFileWithHash(src, dst string) (int64, string, error) {
	in, err := os.Open(src)
	if err != nil {
		return 0, "", err
	}
	defer in.Close()

	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return 0, "", err
	}
	out, err := os.Create(dst)
	if err != nil {
		return 0, "", err
	}
	defer out.Close()

	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(out, h), in)
	if err != nil {
		return 0, "", err
	}
	if err := out.Close(); err != nil {
		return 0, "", err
	}
	return n, hex.EncodeToString(h.Sum(nil)), nil
}

// hashFile은 파일의 SHA-256을 반환한다.
func hashFile(path string) (string, int64, error) {
	in, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer in.Close()

	h := sha256.New()
	n, err := io.Copy(h, in)
	if err != nil {
		return "", 0, err
	}
	return hex.EncodeToString(h.Sum(nil)), n, nil
}

// ── Execute 확장 (지시 27 항목 2) ────────────────────────────────────────

// ExecuteScoped는 백업을 실행한다 (지시 27 D-10).
// 담는 것: ① 그래프 스토어 파일(includesGraph일 때만) ② 노트 원본 ③ 업로드 폴더.
// 각 범위는 backups/{id}/ 아래 graph/·notes/·uploads/로 복사하고
// manifest.json(파일 상대경로·크기·SHA-256, 백업 시각, 포함 범위, 건너뛴 링크 수)을 쓴다.
// 담을 것이 하나도 없으면 failed + 사유. 성공하면 succeeded + byte_size(실제 합계).
func (s *Store) ExecuteScoped(ctx context.Context, id string, includesGraph bool, scope Scope) (int64, error) {
	// 시작: running
	if _, err := s.pool.Exec(ctx,
		`UPDATE backup SET state = 'running' WHERE id = $1`, id); err != nil {
		return 0, fmt.Errorf("backupstore: 상태 갱신 실패 (running): %w", err)
	}

	backupDir := filepath.Join(scope.backupRoot(), id)
	if err := os.MkdirAll(backupDir, 0o755); err != nil {
		s.markFailed(ctx, id, err)
		return 0, fmt.Errorf("backupstore: 백업 디렉토리 생성 실패: %w", err)
	}

	m := manifest{
		CreatedAt:     time.Now().UTC().Format(time.RFC3339),
		IncludesGraph: includesGraph,
	}
	var total int64
	record := func(relPath string, size int64, sum string) {
		m.Files = append(m.Files, manifestFile{Path: relPath, Size: size, SHA256: sum})
		total += size
	}

	// ① 그래프 스토어 파일 (includesGraph일 때만) — 활성 버킷의 .rl 파일.
	if includesGraph {
		buckets, err := s.activeBucketIDs(ctx)
		if err != nil {
			s.markFailed(ctx, id, err)
			return total, err
		}
		for _, bkt := range buckets {
			src := filepath.Join(scope.storesDir(), bkt+".rl")
			if _, err := os.Stat(src); err != nil {
				continue // 스토어 없는 버킷은 건너뜀
			}
			// 지시 481: 그 버킷의 .rl 한 파일만 담는다. 전에는 스토어 폴더 전체를
			// 버킷마다 되풀이해 복사해, 매니페스트에 같은 경로가 여러 번 실렸고
			// 활성이 아닌 버킷의 파일까지 담겼다(그런 매니페스트는 복원이 실패했다).
			rel := bkt + ".rl"
			size, sum, err := copyFileWithHash(src, filepath.Join(backupDir, "graph", rel))
			if err != nil {
				s.markFailed(ctx, id, err)
				return total, fmt.Errorf("backupstore: 스토어 복사 실패 (%s): %w", bkt, err)
			}
			record(filepath.Join("graph", rel), size, sum)
		}
	}

	// ② 원본 노트 폴더.
	notesSrc := scope.notesDir()
	if info, err := os.Stat(notesSrc); err == nil && info.IsDir() {
		skipped, err := copyTree(notesSrc, filepath.Join(backupDir, "notes"),
			copyTreeOptions{onFile: func(rel string, size int64, sum string) {
				record(filepath.Join("notes", rel), size, sum)
			}})
		if err != nil {
			s.markFailed(ctx, id, err)
			return total, fmt.Errorf("backupstore: 노트 복사 실패: %w", err)
		}
		m.SkippedLinks += skipped
	}

	// ③ 업로드 폴더.
	uploadsSrc := scope.uploadsDir()
	if info, err := os.Stat(uploadsSrc); err == nil && info.IsDir() {
		skipped, err := copyTree(uploadsSrc, filepath.Join(backupDir, "uploads"),
			copyTreeOptions{onFile: func(rel string, size int64, sum string) {
				record(filepath.Join("uploads", rel), size, sum)
			}})
		if err != nil {
			s.markFailed(ctx, id, err)
			return total, fmt.Errorf("backupstore: 업로드 복사 실패: %w", err)
		}
		m.SkippedLinks += skipped
	}

	// ④ 링크 기록 파일 폴더 (지시 36 A4 — 수동 링크의 상태 원본이므로 백업에 포함한다).
	linksSrc := scope.linksDir()
	if info, err := os.Stat(linksSrc); err == nil && info.IsDir() {
		skipped, err := copyTree(linksSrc, filepath.Join(backupDir, "links"),
			copyTreeOptions{onFile: func(rel string, size int64, sum string) {
				record(filepath.Join("links", rel), size, sum)
			}})
		if err != nil {
			s.markFailed(ctx, id, err)
			return total, fmt.Errorf("backupstore: 링크 기록 복사 실패: %w", err)
		}
		m.SkippedLinks += skipped
	}

	// 담을 것이 하나도 없으면 failed + 사유 (지시 27 항목 2).
	if len(m.Files) == 0 {
		cause := ErrNothingToBackup
		s.markFailed(ctx, id, cause)
		return 0, cause
	}

	// 매니페스트 쓰기.
	m.TotalBytes = total
	data, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		s.markFailed(ctx, id, err)
		return total, fmt.Errorf("backupstore: 매니페스트 직렬화 실패: %w", err)
	}
	if err := os.WriteFile(filepath.Join(backupDir, "manifest.json"), data, 0o644); err != nil {
		s.markFailed(ctx, id, err)
		return total, fmt.Errorf("backupstore: 매니페스트 쓰기 실패: %w", err)
	}

	// 성공: 상태와 크기 기록 (실제 합계).
	// 지시 122 D-108 결정 1: 같은 문에서 매니페스트의 SHA-256 도 함께 쓴다 —
	// 매니페스트를 방금 썼으므로 여기서는 항상 있다. 복원이 이 값과 먼저 대조한다.
	manifestHash, ok := manifestSHA256(filepath.Join(backupDir, "manifest.json"))
	if !ok {
		s.markFailed(ctx, id, errors.New("backupstore: 매니페스트 재확인 실패"))
		return total, fmt.Errorf("backupstore: 매니페스트 재확인 실패")
	}
	if _, err := s.pool.Exec(ctx,
		`UPDATE backup SET state = 'succeeded', finished_at = now(), byte_size = $2, content_hash = $3
		 WHERE id = $1`, id, total, manifestHash); err != nil {
		return total, fmt.Errorf("backupstore: 완료 기록 실패: %w", err)
	}
	return total, nil
}

// activeBucketIDs는 활성 버킷 ID 목록을 반환한다.
func (s *Store) activeBucketIDs(ctx context.Context) ([]string, error) {
	rows, err := s.pool.Query(ctx,
		"SELECT id FROM bucket WHERE state = 'active' ORDER BY sort_order")
	if err != nil {
		return nil, fmt.Errorf("backupstore: 버킷 목록 조회 실패: %w", err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var bkt string
		if err := rows.Scan(&bkt); err != nil {
			return nil, fmt.Errorf("backupstore: 행 스캔 실패: %w", err)
		}
		ids = append(ids, bkt)
	}
	return ids, rows.Err()
}

// ── 복원 (지시 27 D-11) ──────────────────────────────────────────────────

// Restore는 백업을 복원한다 (POST /backups/{backupId}/restore — 지시 27 D-11).
// 순서: ① 백업이 succeeded인지 확인 ② 매니페스트 검증(해시) ③ 대상 스토어 실행 중이면 409
// ④ 현재 파일을 '복원 전 보관' 폴더(backups/{id}/pre-restore-{시각}/)로 옮긴 뒤
// ⑤ 백업본을 복사 ⑥ 실패하면 보관해 둔 것을 되돌린다.
// 현재 파일을 지우지 않는다 — 되돌릴 수 있어야 한다.
func (s *Store) Restore(ctx context.Context, id string, scope Scope) (*RestoreResult, error) {
	// ① succeeded 확인.
	b, err := s.Get(ctx, id)
	if err != nil {
		return nil, err // ErrNotFound
	}
	if b.State != "succeeded" {
		return nil, ErrNotSucceeded
	}

	// 백업 폴더와 매니페스트.
	backupDir := filepath.Join(scope.backupRoot(), id)
	m, err := loadManifest(backupDir)
	if err != nil {
		return nil, err
	}

	// 지시 122 D-108 결정 2: 파일별 대조보다 먼저 매니페스트 바이트의 SHA-256 을
	// DB 의 content_hash 와 비교한다. 매니페스트와 파일을 같이 고쳐도 여기서 막힌다 —
	// 매니페스트의 파일별 해시만으로는 매니페스트 자체를 다시 쓰면 통과하기 때문이다.
	// 다르면 기존 ErrManifestMismatch 로 거부하고 아무것도 바꾸지 않는다.
	manifestHash, hashOK := manifestSHA256(filepath.Join(backupDir, "manifest.json"))
	if !hashOK {
		return nil, fmt.Errorf("%w: 매니페스트 읽기 실패", ErrManifestMismatch)
	}
	if !hashesEqual(derefHash(b.ContentHash), manifestHash) {
		// 결정 3: 해시가 없는 이전 백업(이 수정 전에 만든 것)은 복원을 막지 않는다 —
		// 막으면 지금 가진 백업이 전부 쓸모없어진다. 대신 파일별 대조만 하고 남긴다.
		if b.ContentHash == nil || *b.ContentHash == "" {
			if s.log != nil {
				s.log.Warn("해시 없는 이전 백업 — 매니페스트 대조만 함")
			}
		} else {
			return nil, fmt.Errorf("%w: 백업 해시 불일치", ErrManifestMismatch)
		}
	}

	// ③ 대상 스토어 실행 중이면 409 (자동으로 멈추지 않는다).
	running, err := s.runningStoreBucketIDs(ctx)
	if err != nil {
		return nil, err
	}
	for _, f := range m.Files {
		if !strings.HasPrefix(f.Path, "graph"+string(filepath.Separator)) {
			continue
		}
		bkt := strings.TrimSuffix(filepath.Base(f.Path), ".rl")
		for _, r := range running {
			if r == bkt {
				return nil, ErrStoreRunning
			}
		}
	}

	// ② 매니페스트 해시 검증 — 하나라도 불일치면 아무것도 바꾸지 않는다.
	for _, f := range m.Files {
		src := filepath.Join(backupDir, f.Path)
		sum, _, err := hashFile(src)
		if err != nil {
			return nil, fmt.Errorf("%w: %s 읽기 실패", ErrManifestMismatch, f.Path)
		}
		if sum != f.SHA256 {
			return nil, fmt.Errorf("%w: %s", ErrManifestMismatch, f.Path)
		}
	}

	// ④ 현재 파일을 pre-restore-{시각}/로 옮긴 뒤 ⑤ 백업본을 복사.
	stamp := time.Now().UTC().Format("20060102T150405Z")
	preDir := filepath.Join(backupDir, "pre-restore-"+stamp)

	// 지시 481: 매니페스트에 같은 경로가 두 번 이상 실려 있으면 첫 항목만 쓴다.
	// 이전 백업은 그래프 파일이 여러 번 적혀 있어, 두 번째 항목에서 이미 옮긴
	// 파일을 다시 옮기려다 복원이 실패했다.
	seenPaths := make(map[string]bool, len(m.Files))
	uniqueFiles := make([]manifestFile, 0, len(m.Files))
	for _, f := range m.Files {
		if seenPaths[f.Path] {
			continue
		}
		seenPaths[f.Path] = true
		uniqueFiles = append(uniqueFiles, f)
	}
	m.Files = uniqueFiles

	items := make([]restoreItem, 0, len(m.Files))

	// 대상 경로 매핑: graph/는 제자리 스토어로, notes/는 노트 루트로, uploads/는 업로드 루트로,
	// links/는 링크 기록 루트로 (지시 36 A4).
	resolve := func(rel string) (string, error) {
		parts := strings.SplitN(rel, string(filepath.Separator), 2)
		if len(parts) != 2 {
			return "", fmt.Errorf("%w: 매니페스트 경로 이상: %s", ErrPathOutside, rel)
		}
		switch parts[0] {
		case "graph":
			return filepath.Join(scope.storesDir(), parts[1]), nil
		case "notes":
			return filepath.Join(scope.notesDir(), parts[1]), nil
		case "uploads":
			return filepath.Join(scope.uploadsDir(), parts[1]), nil
		case "links":
			return filepath.Join(scope.linksDir(), parts[1]), nil
		default:
			return "", fmt.Errorf("%w: 알 수 없는 범위: %s", ErrPathOutside, parts[0])
		}
	}

	for _, f := range m.Files {
		dest, err := resolve(f.Path)
		if err != nil {
			return nil, err
		}
		// 경로 안전: 대상이 정해진 루트 아래인지 확인.
		var rootForCheck string
		switch {
		case strings.HasPrefix(f.Path, "graph"+string(filepath.Separator)):
			rootForCheck = scope.storesDir()
		case strings.HasPrefix(f.Path, "notes"+string(filepath.Separator)):
			rootForCheck = scope.notesDir()
		case strings.HasPrefix(f.Path, "uploads"+string(filepath.Separator)):
			rootForCheck = scope.uploadsDir()
		case strings.HasPrefix(f.Path, "links"+string(filepath.Separator)):
			rootForCheck = scope.linksDir()
		default:
			return nil, fmt.Errorf("%w: 알 수 없는 범위: %s", ErrPathOutside, f.Path)
		}
		ok, err := underRoot(dest, rootForCheck)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, fmt.Errorf("%w: %s", ErrPathOutside, dest)
		}

		info, statErr := os.Stat(dest)
		items = append(items, restoreItem{rel: f.Path, dest: dest, existed: statErr == nil && info.Mode().IsRegular()})
	}

	// 현재 파일을 보관 폴더로 이동 (지시: 현재 파일을 지우지 않는다).
	for i := range items {
		if !items[i].existed {
			continue
		}
		preDest := filepath.Join(preDir, items[i].rel)
		if err := os.MkdirAll(filepath.Dir(preDest), 0o755); err != nil {
			rollbackRestore(items[:i], preDir)
			return nil, err
		}
		if err := os.Rename(items[i].dest, preDest); err != nil {
			rollbackRestore(items[:i], preDir)
			return nil, err
		}
		items[i].preMoved = preDest
	}

	// 백업본을 복사. 실패하면 보관해 둔 것을 되돌린다.
	// 복사 함수는 주입 가능 (지시 30 — 테스트에서 실패 주입).
	// 주의: 이 시점에는 이동 단계가 전부 끝났으므로 실패 시 *전체* items를
	// 롤백해야 한다 (지시 30 결함 수정 — 예전엔 실패 지점까지만 롤백해서,
	// 먼저 이동된 파일이 pre-restore 폴더에 남은 채 제자리에 못 돌아오는
	// 일부 롤백 결함이 있었다).
	copyFn := s.copyFn
	if copyFn == nil {
		copyFn = copyFileWithHash
	}
	restored := 0
	var relPaths []string
	for idx, f := range m.Files {
		src := filepath.Join(backupDir, f.Path)
		if err := os.MkdirAll(filepath.Dir(items[idx].dest), 0o755); err != nil {
			rollbackRestore(items, preDir)
			return nil, err
		}
		if _, _, err := copyFn(src, items[idx].dest); err != nil {
			rollbackRestore(items, preDir)
			return nil, err
		}
		restored++
		relPaths = append(relPaths, f.Path)
	}

	return &RestoreResult{RestoredFiles: restored, PreRestoreDir: preDir, RelPaths: relPaths}, nil
}

// restoreItem은 복원 중 파일 하나의 상태다.
type restoreItem struct {
	rel      string // 백업 기준 상대경로
	dest     string // 제자리 대상 경로
	existed  bool   // 복원 전 파일이 있었는지
	preMoved string // 보관 폴더로 옮긴 경로 (없었으면 "")
}

// ErrNotSucceeded는 완료되지 않은 백업의 복원 시도 시 (지시 27 D-11).
var ErrNotSucceeded = errors.New("backupstore: 완료된 백업만 복원 가능")

// rollbackRestore는 복사 실패 시 보관해 둔 파일을 제자리로 되돌린다.
// 복원 중 새로 생긴 파일(원본이 없었던 것)은 제거한다.
func rollbackRestore(items []restoreItem, preDir string) {
	for _, it := range items {
		if it.preMoved == "" {
			// 복원 중 새로 생긴 파일은 제거 (보관된 originals는 유지).
			_ = os.Remove(it.dest)
			continue
		}
		_ = os.MkdirAll(filepath.Dir(it.dest), 0o755)
		_ = os.Rename(it.preMoved, it.dest)
	}
	_ = preDir
}

// loadManifest는 백업 폴더의 매니페스트를 읽고 검증한다.
func loadManifest(backupDir string) (*manifest, error) {
	data, err := os.ReadFile(filepath.Join(backupDir, "manifest.json"))
	if err != nil {
		if os.IsNotExist(err) {
			return nil, ErrManifestMissing
		}
		return nil, err
	}
	var m manifest
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, fmt.Errorf("%w: 매니페스트 파싱 실패", ErrManifestMismatch)
	}
	return &m, nil
}

// runningStoreBucketIDs는 실행 중인 스토어의 버킷 ID 목록을 반환한다.
func (s *Store) runningStoreBucketIDs(ctx context.Context) ([]string, error) {
	rows, err := s.pool.Query(ctx,
		"SELECT bucket_id FROM bucket_store WHERE state = 'running'")
	if err != nil {
		return nil, fmt.Errorf("backupstore: 스토어 상태 조회 실패: %w", err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var bkt string
		if err := rows.Scan(&bkt); err != nil {
			return nil, fmt.Errorf("backupstore: 행 스캔 실패: %w", err)
		}
		ids = append(ids, bkt)
	}
	return ids, rows.Err()
}
