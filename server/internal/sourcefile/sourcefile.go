// Package sourcefile는 노드의 원본 파일을 읽고 발췌 위치를 찾는 로직을 구현한다.
// 지시 44 D-37: 텍스트 원본만(.md·.markdown·.txt), 요청 인자로 경로 받지 않음,
// 허용 루트(노트 저장 폴더·UPLOAD_ROOT) 아래 일반 파일만, 5MB 상한,
// 유효한 UTF-8만. 어긋나면 읽지 않고 contextAvailable=false + 고정 문구 reason.
package sourcefile

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

// 상수 — 지시 44 D-37
const (
	MaxSourceSize     = 5 * 1024 * 1024 // 5MB
	AllowedExtensions = ".md|.markdown|.txt"
	ContextWindow     = 600 // 앞뒤 600자 룬 단위
)

// ErrNotFound는 원본 파일을 찾지 못한 경우다.
var ErrNotFound = errors.New("원본 파일을 찾을 수 없음")

// ErrNotUnderAllowedRoot는 허용 루트 밖의 파일인 경우다.
var ErrNotUnderAllowedRoot = errors.New("허용 루트 밖의 파일")

// ErrNotRegularFile는 일반 파일이 아닌 경우다 (심볼릭 링크·디렉토리 등).
var ErrNotRegularFile = errors.New("일반 파일이 아님")

// ErrExtensionNotAllowed는 확장자가 허용되지 않는 경우다.
var ErrExtensionNotAllowed = errors.New("허용되지 않는 확장자")

// ErrSizeExceeded는 파일 크기가 5MB를 초과하는 경우다.
var ErrSizeExceeded = errors.New("파일 크기가 5MB 초과")

// ErrInvalidUTF8는 유효하지 않은 UTF-8인 경우다.
var ErrInvalidUTF8 = errors.New("유효하지 않은 UTF-8")

// ErrExcerptNotFound는 발췌를 원본에서 찾지 못한 경우다.
var ErrExcerptNotFound = errors.New("원본에서 발췌 위치를 찾지 못함")

// Reader는 원본 파일을 읽고 발췌 위치를 찾는 리더다.
type Reader struct {
	noteRoot   string // 노트 저장 폴더 절대 경로
	uploadRoot string // 업로드 루트 절대 경로 (UPLOAD_ROOT)
}

// NewReader는 원본 파일 리더를 만든다.
// noteRoot: 노트 저장 폴더 절대 경로 (예: "ws-local/notes").
// uploadRoot: 업로드 루트 절대 경로 (예: "ws-local/uploads").
func NewReader(noteRoot, uploadRoot string) *Reader {
	return &Reader{
		noteRoot:   noteRoot,
		uploadRoot: uploadRoot,
	}
}

// FindSourceFile은 노드 source로 원본 파일을 찾는다.
// 지시 44 D-37: 요청 인자로 경로 받지 않음, source로만 찾음.
// 반환값: 절대 경로 (허용 루트 아래), 에러.
func (r *Reader) FindSourceFile(source string) (string, error) {
	if source == "" {
		return "", ErrNotFound
	}

	// 확장자 검사
	ext := strings.ToLower(filepath.Ext(source))
	if !isAllowedExtension(ext) {
		return "", ErrExtensionNotAllowed
	}

	// 두 허용 루트에서 파일 찾기
	// 1. 노트 저장 폴더: {noteRoot}/{버킷ID}/{노트ID}.md
	//    source가 "{버킷ID}/{노트ID}" 형식이면 노트로 간주
	// 2. 업로드 루트: {uploadRoot}/{jobID}/{safeName}
	//    source가 "{jobID}/{safeName}" 형식이면 업로드로 간주

	// 노트 파일 시도
	notePath := filepath.Join(r.noteRoot, source)
	if absPath, err := r.resolveAndValidate(notePath); err == nil {
		return absPath, nil
	}

	// 업로드 파일 시도
	uploadPath := filepath.Join(r.uploadRoot, source)
	if absPath, err := r.resolveAndValidate(uploadPath); err == nil {
		return absPath, nil
	}

	return "", ErrNotFound
}

// ReadSourceFile은 원본 파일을 읽고 내용을 반환한다.
// 지시 44 D-37: 5MB 상한, 유효한 UTF-8만.
func (r *Reader) ReadSourceFile(absPath string) ([]byte, error) {
	// 파일 크기 검사
	info, err := os.Stat(absPath)
	if err != nil {
		return nil, err
	}
	if info.Size() > MaxSourceSize {
		return nil, ErrSizeExceeded
	}

	// 파일 읽기
	f, err := os.Open(absPath)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	// 5MB + 1바이트까지 읽어서 초과 확인
	data, err := io.ReadAll(io.LimitReader(f, MaxSourceSize+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > MaxSourceSize {
		return nil, ErrSizeExceeded
	}

	// UTF-8 검사
	if !utf8.Valid(data) {
		return nil, ErrInvalidUTF8
	}

	return data, nil
}

// FindExcerptContext는 발췌를 원본에서 찾고 앞뒤 컨텍스트를 반환한다.
// 지시 44 D-37: 발췌 첫 일치 위치를 찾고 앞 600자·뒤 600자를 룬 단위로 자른다.
// 반환값: before, excerpt(원본에서 찾은 부분), after, truncatedBefore, truncatedAfter, 에러.
func (r *Reader) FindExcerptContext(data []byte, excerpt string) (before, after string, truncBefore, truncAfter bool, err error) {
	if excerpt == "" {
		return "", "", false, false, ErrExcerptNotFound
	}

	text := string(data)

	// 정규화 비교 — 연속 공백·줄바꿈을 한 칸으로 보는 비교를 쓰되 원문 위치로 되돌린다.
	// 지시 44 D-37: 공백·줄바꿈만 다른 발췌도 찾는다.
	// 정규화된 원본에서 각 문자의 원문 위치를 추적한다.

	type charPos struct {
		r    rune
		orig int // 원문에서의 바이트 위치
	}

	var normalized []charPos
	lastWasSpace := false
	for i, r2 := range text {
		if r2 == ' ' || r2 == '\t' || r2 == '\n' || r2 == '\r' {
			if !lastWasSpace {
				normalized = append(normalized, charPos{r: ' ', orig: i})
				lastWasSpace = true
			}
		} else {
			normalized = append(normalized, charPos{r: r2, orig: i})
			lastWasSpace = false
		}
	}

	// 정규화된 발췌 만들기
	var normalizedExcerpt []rune
	lastWasSpace = false
	for _, r2 := range excerpt {
		if r2 == ' ' || r2 == '\t' || r2 == '\n' || r2 == '\r' {
			if !lastWasSpace {
				normalizedExcerpt = append(normalizedExcerpt, ' ')
				lastWasSpace = true
			}
		} else {
			normalizedExcerpt = append(normalizedExcerpt, r2)
			lastWasSpace = false
		}
	}

	// 첫 일치 찾기
	if len(normalizedExcerpt) == 0 || len(normalized) < len(normalizedExcerpt) {
		return "", "", false, false, ErrExcerptNotFound
	}

	matchStart := -1
	for i := 0; i <= len(normalized)-len(normalizedExcerpt); i++ {
		match := true
		for j, er := range normalizedExcerpt {
			if normalized[i+j].r != er {
				match = false
				break
			}
		}
		if match {
			matchStart = i
			break
		}
	}

	if matchStart < 0 {
		return "", "", false, false, ErrExcerptNotFound
	}

	// 원문 위치로 역환원
	origStart := normalized[matchStart].orig
	matchEndIdx := matchStart + len(normalizedExcerpt)
	var origEnd int
	if matchEndIdx < len(normalized) {
		origEnd = normalized[matchEndIdx].orig
	} else {
		origEnd = len(text)
	}

	// 앞뒤 600자 룬 단위 자르기
	runes := []rune(text)
	excerptStartRune := runeLen(text[:origStart])
	excerptEndRune := runeLen(text[:origEnd])

	// 앞 컨텍스트
	beforeStart := 0
	truncBefore = false
	if excerptStartRune > ContextWindow {
		beforeStart = excerptStartRune - ContextWindow
		truncBefore = true
	}
	before = string(runes[beforeStart:excerptStartRune])

	// 뒤 컨텍스트
	afterEnd := excerptEndRune + ContextWindow
	truncAfter = false
	if afterEnd > len(runes) {
		afterEnd = len(runes)
	} else {
		truncAfter = true
	}
	after = string(runes[excerptEndRune:afterEnd])

	return before, after, truncBefore, truncAfter, nil
}

// normalizeText는 텍스트를 정규화한다 — 연속 공백·줄바꿈을 한 칸으로.
func normalizeText(s string) string {
	// 연속 공백(스페이스·탭·줄바꿈)을 한 칸으로
	var result strings.Builder
	lastWasSpace := false
	for _, r := range s {
		if r == ' ' || r == '\t' || r == '\n' || r == '\r' {
			if !lastWasSpace {
				result.WriteRune(' ')
				lastWasSpace = true
			}
		} else {
			result.WriteRune(r)
			lastWasSpace = false
		}
	}
	return result.String()
}

// normalizeWithMapping은 텍스트를 정규화하고 원문 위치 매핑을 반환한다.
// 반환값: 정규화된 텍스트, 매핑 (정규화된 위치 → 원문 위치).
func normalizeWithMapping(s string) (string, []int) {
	var result strings.Builder
	mapping := []int{}
	lastWasSpace := false

	for i, r := range s {
		if r == ' ' || r == '\t' || r == '\n' || r == '\r' {
			if !lastWasSpace {
				result.WriteRune(' ')
				mapping = append(mapping, i)
				lastWasSpace = true
			}
		} else {
			result.WriteRune(r)
			mapping = append(mapping, i)
			lastWasSpace = false
		}
	}
	return result.String(), mapping
}

// runeLen은 문자열의 룬 수를 반환한다.
func runeLen(s string) int {
	return len([]rune(s))
}

// resolveAndValidate는 경로를 절대 경로화하고 검증한다.
// 지시 44 D-37: 심볼릭 링크 해소 → 허용 루트 아래 일반 파일만.
func (r *Reader) resolveAndValidate(path string) (string, error) {
	// 절대 경로화
	absPath, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}

	// 심볼릭 링크 해소
	resolvedPath, err := filepath.EvalSymlinks(absPath)
	if err != nil {
		// 파일이 없으면 NotFound
		if os.IsNotExist(err) {
			return "", ErrNotFound
		}
		return "", err
	}

	// 일반 파일 검사
	info, err := os.Stat(resolvedPath)
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", ErrNotRegularFile
	}

	// 허용 루트 아래인지 검사
	// 지시 47 ③: 루트가 비어 있으면 아무 경로도 허용하지 않는다 (빈 루트를 '전체 허용'으로 취급하지 않음).
	// 지시 48 K2: 루트도 심볼릭 링크를 해소해서 비교한다 — 대상 경로는 이미 해소한 상태이므로
	// 루트만 그대로 두면(예: macOS 임시 폴더는 /var → /private/var 로 심링크)
	// 정상 파일이 '루트 밖'으로 거부된다. 루트가 없으면 그 루트는 '없음'으로 보고 거부한다.
	if r.rootContains(r.noteRoot, resolvedPath) || r.rootContains(r.uploadRoot, resolvedPath) {
		return resolvedPath, nil
	}

	return "", ErrNotUnderAllowedRoot
}

// rootContains는 루트 아래에 경로가 있는지 검사한다.
// 지시 48 K2: 빈 루트·없는 루트는 false (허용하지 않는다).
func (r *Reader) rootContains(root, resolvedPath string) bool {
	if root == "" {
		return false
	}
	rootAbs, err := filepath.Abs(root)
	if err != nil {
		return false
	}
	// 루트 자체의 심볼릭 링크를 해소한다 — 루트가 없으면 거부.
	rootResolved, err := filepath.EvalSymlinks(rootAbs)
	if err != nil {
		return false
	}
	return isUnderRoot(resolvedPath, rootResolved)
}

// isAllowedExtension은 확장자가 허용되는지 검사한다.
func isAllowedExtension(ext string) bool {
	allowed := strings.Split(AllowedExtensions, "|")
	for _, a := range allowed {
		if ext == a {
			return true
		}
	}
	return false
}

// isUnderRoot는 경로가 루트 아래인지 검사한다.
// 지시 47 ③: 루트가 빈 문자열이면 어떤 경로도 허용하지 않는다.
// 지시 48 K2: 두 값은 이미 절대 경로이고 루트는 심볼릭 링크가 해소된 값이어야 한다.
func isUnderRoot(path, root string) bool {
	if root == "" {
		return false
	}
	rel, err := filepath.Rel(root, path)
	if err != nil {
		return false
	}
	// rel이 ".."으로 시작하면 루트 밖
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// FormatError는 에러를 고정 문구 reason으로 변환한다.
// 지시 44 D-37: 어긋나면 읽지 않고 contextAvailable=false + 고정 문구 reason.
func FormatError(err error) string {
	switch {
	case errors.Is(err, ErrNotFound):
		return "원본 파일을 찾을 수 없음"
	case errors.Is(err, ErrNotUnderAllowedRoot):
		return "허용 루트 밖의 파일"
	case errors.Is(err, ErrNotRegularFile):
		return "일반 파일이 아님"
	case errors.Is(err, ErrExtensionNotAllowed):
		return "허용되지 않는 확장자"
	case errors.Is(err, ErrSizeExceeded):
		return "파일 크기가 5MB 초과"
	case errors.Is(err, ErrInvalidUTF8):
		return "유효하지 않은 UTF-8"
	case errors.Is(err, ErrExcerptNotFound):
		return "원본에서 발췌 위치를 찾지 못함"
	default:
		return fmt.Sprintf("원본 읽기 실패: %v", err)
	}
}
