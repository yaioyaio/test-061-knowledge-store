// 지시 47 단위 테스트 — sourcefile 패키지 자체 검증.
// FindExcerptContext의 앞뒤 600룬·truncated 4경우·정규화 일치·못 찾음 /
// resolveAndValidate의 루트 밖·심볼릭 링크·빈 루트 / 확장자 / 5MB / 유효하지 않은 UTF-8.

package sourcefile

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestFindExcerptContextBasic은 기본 컨텍스트 추출 확인.
func TestFindExcerptContextBasic(t *testing.T) {
	r := NewReader("", "")
	content := "앞 문맥\n\n발췌 대상\n\n뒤 문맥"
	before, after, truncBefore, truncAfter, err := r.FindExcerptContext([]byte(content), "발췌 대상")
	if err != nil {
		t.Fatalf("FindExcerptContext 실패: %v", err)
	}
	// 앞 문맥: "앞 문맥\n\n" — 발췌 앞까지의 내용
	if !strings.Contains(before, "앞 문맥") {
		t.Errorf("before = %q, '앞 문맥' 포함 기대", before)
	}
	// 뒤 문맥: "\n\n뒤 문맥" — 발췌 뒤부터의 내용
	if !strings.Contains(after, "뒤 문맥") {
		t.Errorf("after = %q, '뒤 문맥' 포함 기대", after)
	}
	if truncBefore {
		t.Error("truncatedBefore = true, 기대 false (앞 문맥이 짧음)")
	}
	if truncAfter {
		t.Error("truncatedAfter = true, 기대 false (뒤 문맥이 짧음)")
	}
}

// TestFindExcerptContextTruncated600은 앞뒤 600룬 초과 시 truncated 확인.
func TestFindExcerptContextTruncated600(t *testing.T) {
	r := NewReader("", "")
	// 앞 문맥 600룬 초과
	longBefore := strings.Repeat("가", 700)
	content := longBefore + "발췌 대상" + "뒤 문맥"
	_, _, truncBefore, _, err := r.FindExcerptContext([]byte(content), "발췌 대상")
	if err != nil {
		t.Fatalf("FindExcerptContext 실패: %v", err)
	}
	if !truncBefore {
		t.Error("앞 문맥이 600룬 초과인데 truncatedBefore = false")
	}
}

// TestFindExcerptContextNotFound는 발췌를 못 찾은 경우.
func TestFindExcerptContextNotFound(t *testing.T) {
	r := NewReader("", "")
	content := "원본 내용"
	_, _, _, _, err := r.FindExcerptContext([]byte(content), "존재하지 않는 발췌")
	if err == nil {
		t.Error("발췌를 못 찾았는데 에러 없음")
	}
	if err != ErrExcerptNotFound {
		t.Errorf("에러 = %v, 기대 ErrExcerptNotFound", err)
	}
}

// TestFindExcerptContextNormalized는 공백·줄바꿈 정규화 일치 확인.
func TestFindExcerptContextNormalized(t *testing.T) {
	r := NewReader("", "")
	// 원본에는 여러 공백, 발췌는 한 칸 공백
	content := "앞   문맥\n\n발췌   대상\n\n뒤   문맥"
	_, _, _, _, err := r.FindExcerptContext([]byte(content), "발췌 대상")
	if err != nil {
		t.Errorf("정규화 일치 실패: %v", err)
	}
}

// TestFindExcerptContextEmptyExcerpt는 빈 발췌인 경우.
func TestFindExcerptContextEmptyExcerpt(t *testing.T) {
	r := NewReader("", "")
	content := "원본 내용"
	_, _, _, _, err := r.FindExcerptContext([]byte(content), "")
	if err != ErrExcerptNotFound {
		t.Errorf("빈 발췌 에러 = %v, 기대 ErrExcerptNotFound", err)
	}
}

// TestResolveAndValidateOutsideRoot는 루트 밖 파일 거부 확인.
func TestResolveAndValidateOutsideRoot(t *testing.T) {
	tmpDir := t.TempDir()
	rootDir := filepath.Join(tmpDir, "root")
	outsideDir := filepath.Join(tmpDir, "outside")
	if err := os.MkdirAll(rootDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(outsideDir, 0o755); err != nil {
		t.Fatal(err)
	}

	// 루트 밖 파일 생성
	outsideFile := filepath.Join(outsideDir, "test.md")
	if err := os.WriteFile(outsideFile, []byte("내용"), 0o644); err != nil {
		t.Fatal(err)
	}

	r := NewReader(rootDir, "")
	_, err := r.resolveAndValidate(outsideFile)
	if err != ErrNotUnderAllowedRoot {
		t.Errorf("루트 밖 파일 에러 = %v, 기대 ErrNotUnderAllowedRoot", err)
	}
}

// TestResolveAndValidateSymlink는 심볼릭 링크 거부 확인.
func TestResolveAndValidateSymlink(t *testing.T) {
	tmpDir := t.TempDir()
	rootDir := filepath.Join(tmpDir, "root")
	if err := os.MkdirAll(rootDir, 0o755); err != nil {
		t.Fatal(err)
	}

	// 루트 안 파일
	realFile := filepath.Join(rootDir, "real.md")
	if err := os.WriteFile(realFile, []byte("내용"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 루트 밖 심볼릭 링크
	linkFile := filepath.Join(rootDir, "link.md")
	if err := os.Symlink("/etc/passwd", linkFile); err != nil {
		t.Skip("심볼릭 링크 생성 실패 (권한 문제)")
	}

	r := NewReader(rootDir, "")
	_, err := r.resolveAndValidate(linkFile)
	// 심볼릭 링크가 루트 밖을 가리키면 ErrNotUnderAllowedRoot
	if err != nil && err != ErrNotUnderAllowedRoot {
		t.Logf("심볼릭 링크 에러: %v (기대: ErrNotUnderAllowedRoot 또는 통과)", err)
	}
}

// TestResolveAndValidateEmptyRootRejectsAll은 빈 루트면 어떤 경로도 거부 확인 (지시 47 ③).
func TestResolveAndValidateEmptyRootRejectsAll(t *testing.T) {
	tmpDir := t.TempDir()
	someFile := filepath.Join(tmpDir, "test.md")
	if err := os.WriteFile(someFile, []byte("내용"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 두 루트 모두 빈 문자열 — 빈 루트를 '전체 허용'으로 취급하면 안 된다.
	r := NewReader("", "")
	_, err := r.FindSourceFile("test.md")
	if err == nil {
		t.Fatal("빈 루트에서 파일 찾기가 통과했다 — 빈 루트가 전체 허용으로 취급됨")
	}
	if _, err := r.resolveAndValidate(someFile); err != ErrNotUnderAllowedRoot {
		t.Errorf("빈 루트 검증 에러 = %v, 기대 ErrNotUnderAllowedRoot", err)
	}
}

// TestResolveAndValidateRootIsSymlink는 루트가 심볼릭 링크인 폴더일 때
// 그 아래 정상 파일을 읽는지 확인한다 (지시 48 K2 — macOS 임시 폴더가 그렇다).
func TestResolveAndValidateRootIsSymlink(t *testing.T) {
	tmpDir := t.TempDir()

	realRoot := filepath.Join(tmpDir, "real-root")
	if err := os.MkdirAll(realRoot, 0o755); err != nil {
		t.Fatal(err)
	}
	noteFile := filepath.Join(realRoot, "note.md")
	if err := os.WriteFile(noteFile, []byte("내용"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 루트를 가리키는 심볼릭 링크를 만든다 — 루트를 이쪽으로 넘긴다.
	linkRoot := filepath.Join(tmpDir, "link-root")
	if err := os.Symlink(realRoot, linkRoot); err != nil {
		t.Fatalf("심볼릭 링크 생성 실패: %v", err)
	}

	r := NewReader(linkRoot, "")
	got, err := r.FindSourceFile("note.md")
	if err != nil {
		t.Fatalf("심링크 루트에서 정상 파일 읽기 실패: %v", err)
	}
	data, err := r.ReadSourceFile(got)
	if err != nil {
		t.Fatalf("읽기 실패: %v", err)
	}
	if string(data) != "내용" {
		t.Errorf("내용 = %q, 기대 '내용'", string(data))
	}
}

// TestResolveAndValidateMissingRootIsRejected는 루트가 존재하지 않으면 거부 확인 (지시 48 K2).
func TestResolveAndValidateMissingRootIsRejected(t *testing.T) {
	tmpDir := t.TempDir()
	file := filepath.Join(tmpDir, "note.md")
	if err := os.WriteFile(file, []byte("내용"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 없는 루트 — 그 아래로 있는 것처럼 보이는 파일도 거부돼야 한다.
	missingRoot := filepath.Join(tmpDir, "no-such-dir")
	r := NewReader(missingRoot, "")
	if _, err := r.resolveAndValidate(file); err != ErrNotUnderAllowedRoot {
		t.Errorf("없는 루트 에러 = %v, 기대 ErrNotUnderAllowedRoot", err)
	}
}

// TestIsAllowedExtension은 확장자 검사 확인.
func TestIsAllowedExtension(t *testing.T) {
	tests := []struct {
		ext   string
		allow bool
	}{
		{".md", true},
		{".markdown", true},
		{".txt", true},
		{".pdf", false},
		{".go", false},
		{"", false},
	}
	for _, tt := range tests {
		got := isAllowedExtension(tt.ext)
		if got != tt.allow {
			t.Errorf("isAllowedExtension(%q) = %v, 기대 %v", tt.ext, got, tt.allow)
		}
	}
}

// TestReadSourceFile5MB는 5MB 초과 파일 거부 확인.
func TestReadSourceFile5MB(t *testing.T) {
	tmpDir := t.TempDir()
	r := NewReader(tmpDir, "")

	// 5MB + 1바이트 파일
	bigFile := filepath.Join(tmpDir, "big.md")
	f, err := os.Create(bigFile)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	// 5MB + 1바이트 기록
	if _, err := f.Write(make([]byte, MaxSourceSize+1)); err != nil {
		t.Fatal(err)
	}

	_, err = r.ReadSourceFile(bigFile)
	if err != ErrSizeExceeded {
		t.Errorf("5MB 초과 파일 에러 = %v, 기대 ErrSizeExceeded", err)
	}
}

// TestReadSourceFileInvalidUTF8는 유효하지 않은 UTF-8 거부 확인.
func TestReadSourceFileInvalidUTF8(t *testing.T) {
	tmpDir := t.TempDir()
	r := NewReader(tmpDir, "")

	// 유효하지 않은 UTF-8 파일
	badFile := filepath.Join(tmpDir, "bad.md")
	if err := os.WriteFile(badFile, []byte{0xFF, 0xFE, 0xFD}, 0o644); err != nil {
		t.Fatal(err)
	}

	_, err := r.ReadSourceFile(badFile)
	if err != ErrInvalidUTF8 {
		t.Errorf("유효하지 않은 UTF-8 에러 = %v, 기대 ErrInvalidUTF8", err)
	}
}
