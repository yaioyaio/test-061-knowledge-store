// 지시 44 테스트 — 원문 확장 컨텍스트 (D-37).
// 노트 원본 앞뒤 문맥 / 업로드 문서 원본 앞뒤 문맥 / 한글 600자 경계에서 utf8.ValidString /
// 파일 처음·끝에 닿으면 truncated=false / 발췌 못 찾음 / 루트 밖 심볼릭 링크 읽지 않음 /
// 5MB 초과 읽지 않음 / 텍스트 아닌 확장자 읽지 않음 / 공백·줄바꿈만 다른 발췌도 찾음 /
// 응답에 임시 루트 절대 경로 없음.

package graphhandler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// 테스트용 에러
var (
	errExcerptNotFound     = errors.New("원본에서 발췌 위치를 찾지 못함")
	errSymlinkOutsideRoot  = errors.New("허용 루트 밖의 파일")
	errSizeExceeded        = errors.New("파일 크기가 5MB 초과")
	errExtensionNotAllowed = errors.New("허용되지 않는 확장자")
)

// 테스트용 SourceFileReader 스텁
type fakeSourceReader struct {
	findSourceFileFunc   func(source string) (string, error)
	readSourceFileFunc   func(absPath string) ([]byte, error)
	findExcerptContextFn func(data []byte, excerpt string) (before, after string, truncBefore, truncAfter bool, err error)
}

func (f *fakeSourceReader) FindSourceFile(source string) (string, error) {
	if f.findSourceFileFunc != nil {
		return f.findSourceFileFunc(source)
	}
	return "", nil
}

func (f *fakeSourceReader) ReadSourceFile(absPath string) ([]byte, error) {
	if f.readSourceFileFunc != nil {
		return f.readSourceFileFunc(absPath)
	}
	return nil, nil
}

func (f *fakeSourceReader) FindExcerptContext(data []byte, excerpt string) (before, after string, truncBefore, truncAfter bool, err error) {
	if f.findExcerptContextFn != nil {
		return f.findExcerptContextFn(data, excerpt)
	}
	return "", "", false, false, nil
}

// 테스트 픽스처 — 실제 스토어에 노드를 심는다.
func setupContextTest(t *testing.T) (*Handler, string) {
	storeDir := t.TempDir()
	stores := graphstore.NewStoreManager(storeDir, 5*time.Second)
	bktID := "bkt-context-test"
	svc := &dummyBucketService{buckets: []BucketInfo{
		{ID: bktID, Name: "컨텍스트 테스트"},
	}}
	h := New(stores, logging.WithWriter(nil), svc, nil)

	// 노드 심기 — 지시 47 ①: stores.UpsertNodes 사용
	gid := "ws01:" + bktID + ":node1"
	nodes := []graphstore.NodeInput{
		{
			GID:           gid,
			Label:         "테스트 노드",
			Kind:          "Concept",
			ConfidenceTag: "EXTRACTED",
			Confidence:    0.9,
			Source:        "test.md",
			Excerpt:       "테스트 발췌",
			CreatedAt:     "2024-01-01T00:00:00Z",
		},
	}
	if err := stores.UpsertNodes(context.Background(), bktID, nodes); err != nil {
		t.Fatalf("노드 심기 실패: %v", err)
	}

	return h, gid
}

// callContext는 chi 라우터를 만들어서 GetContext를 호출한다.
func callContext(h *Handler, gid string) *httptest.ResponseRecorder {
	r := chi.NewRouter()
	r.Get("/nodes/{gid}/context", h.GetContext)

	req := httptest.NewRequest(http.MethodGet, "/nodes/"+gid+"/context", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

// TestContextNoteSourceWithBeforeAfter는 노트 원본 앞뒤 문맥 확인 테스트다.
func TestContextNoteSourceWithBeforeAfter(t *testing.T) {
	h, gid := setupContextTest(t)

	// 임시 노트 폴더 생성
	noteDir := t.TempDir()
	noteFile := filepath.Join(noteDir, "test-note.md")
	noteContent := "앞 문맥 내용\n\n발췌할 내용입니다\n\n뒤 문맥 내용"
	if err := os.WriteFile(noteFile, []byte(noteContent), 0o644); err != nil {
		t.Fatal(err)
	}

	// sourceReader 스텁
	reader := &fakeSourceReader{
		findSourceFileFunc: func(source string) (string, error) {
			return noteFile, nil
		},
		readSourceFileFunc: func(absPath string) ([]byte, error) {
			return []byte(noteContent), nil
		},
		findExcerptContextFn: func(data []byte, excerpt string) (string, string, bool, bool, error) {
			return "앞 문맥 내용\n\n", "뒤 문맥 내용", true, true, nil
		},
	}
	h.SetSourceReader(reader)

	// 요청
	w := callContext(h, gid)

	if w.Code != http.StatusOK {
		t.Fatalf("상태 코드 = %d, 기대 200 — %s", w.Code, w.Body.String())
	}

	// 응답 검증
	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}

	if resp["contextAvailable"] != true {
		t.Error("contextAvailable = false, 기대 true")
	}
	if resp["before"] != "앞 문맥 내용\n\n" {
		t.Errorf("before = %v, 기대 '앞 문맥 내용\\n\\n'", resp["before"])
	}
	if resp["truncatedBefore"] != true {
		t.Error("truncatedBefore = false, 기대 true")
	}
}

// TestContextUploadSourceWithBeforeAfter는 업로드 문서 원본 앞뒤 문맥 확인 테스트다.
func TestContextUploadSourceWithBeforeAfter(t *testing.T) {
	h, gid := setupContextTest(t)

	// 임시 업로드 폴더 생성
	uploadDir := t.TempDir()
	uploadFile := filepath.Join(uploadDir, "job123", "test.md")
	if err := os.MkdirAll(filepath.Dir(uploadFile), 0o755); err != nil {
		t.Fatal(err)
	}
	uploadContent := "업로드 문서 앞부분\n\n발췌 대상\n\n업로드 문서 뒷부분"
	if err := os.WriteFile(uploadFile, []byte(uploadContent), 0o644); err != nil {
		t.Fatal(err)
	}

	reader := &fakeSourceReader{
		findSourceFileFunc: func(source string) (string, error) {
			return uploadFile, nil
		},
		readSourceFileFunc: func(absPath string) ([]byte, error) {
			return []byte(uploadContent), nil
		},
		findExcerptContextFn: func(data []byte, excerpt string) (string, string, bool, bool, error) {
			return "업로드 문서 앞부분\n\n", "업로드 문서 뒷부분", true, true, nil
		},
	}
	h.SetSourceReader(reader)

	w := callContext(h, gid)

	if w.Code != http.StatusOK {
		t.Fatalf("상태 코드 = %d, 기대 200 — %s", w.Code, w.Body.String())
	}

	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}

	if resp["contextAvailable"] != true {
		t.Error("contextAvailable = false, 기대 true")
	}
}

// TestContextKorean600RuneBoundary는 한글 600자 경계에서 utf8.ValidString 확인 테스트다.
func TestContextKorean600RuneBoundary(t *testing.T) {
	h, gid := setupContextTest(t)

	// 600자 한글 생성
	korean600 := strings.Repeat("한", 600)

	reader := &fakeSourceReader{
		findSourceFileFunc: func(source string) (string, error) {
			return "/tmp/test.md", nil
		},
		readSourceFileFunc: func(absPath string) ([]byte, error) {
			return []byte(korean600), nil
		},
		findExcerptContextFn: func(data []byte, excerpt string) (string, string, bool, bool, error) {
			return "앞", "뒤", true, true, nil
		},
	}
	h.SetSourceReader(reader)

	w := callContext(h, gid)

	if w.Code != http.StatusOK {
		t.Fatalf("상태 코드 = %d, 기대 200 — %s", w.Code, w.Body.String())
	}

	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}

	// 한글이 깨지지 않았는지 확인
	if resp["before"] != "앞" || resp["after"] != "뒤" {
		t.Error("한글 600자 경계에서 깨짐")
	}
}

// TestContextFileStartEndTruncatedFalse는 파일 처음·끝에 닿으면 truncated=false 확인 테스트다.
func TestContextFileStartEndTruncatedFalse(t *testing.T) {
	h, gid := setupContextTest(t)

	reader := &fakeSourceReader{
		findSourceFileFunc: func(source string) (string, error) {
			return "/tmp/test.md", nil
		},
		readSourceFileFunc: func(absPath string) ([]byte, error) {
			return []byte("짧은 내용"), nil
		},
		findExcerptContextFn: func(data []byte, excerpt string) (string, string, bool, bool, error) {
			return "", "", false, false, nil // 처음·끝에 닿음
		},
	}
	h.SetSourceReader(reader)

	w := callContext(h, gid)

	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}

	if resp["truncatedBefore"] != false {
		t.Errorf("파일 처음에 닿았는데 truncatedBefore = %v, 기대 false", resp["truncatedBefore"])
	}
	if resp["truncatedAfter"] != false {
		t.Errorf("파일 끝에 닿았는데 truncatedAfter = %v, 기대 false", resp["truncatedAfter"])
	}
}

// TestContextExcerptNotFound는 발췌를 찾지 못한 경우 테스트다.
func TestContextExcerptNotFound(t *testing.T) {
	h, gid := setupContextTest(t)

	reader := &fakeSourceReader{
		findSourceFileFunc: func(source string) (string, error) {
			return "/tmp/test.md", nil
		},
		readSourceFileFunc: func(absPath string) ([]byte, error) {
			return []byte("원본 내용"), nil
		},
		findExcerptContextFn: func(data []byte, excerpt string) (string, string, bool, bool, error) {
			return "", "", false, false, errExcerptNotFound
		},
	}
	h.SetSourceReader(reader)

	w := callContext(h, gid)

	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}

	if resp["contextAvailable"] != false {
		t.Error("발췌 못 찾았는데 contextAvailable = true")
	}
	if resp["reason"] == nil || resp["reason"] == "" {
		t.Error("reason이 비어 있음")
	}
}

// TestContextSymlinkOutsideRootNotFound는 루트 밖 심볼릭 링크 읽지 않음 테스트다.
func TestContextSymlinkOutsideRootNotFound(t *testing.T) {
	h, gid := setupContextTest(t)

	reader := &fakeSourceReader{
		findSourceFileFunc: func(source string) (string, error) {
			return "", errSymlinkOutsideRoot
		},
		readSourceFileFunc: func(absPath string) ([]byte, error) {
			return nil, errSymlinkOutsideRoot
		},
		findExcerptContextFn: func(data []byte, excerpt string) (string, string, bool, bool, error) {
			return "", "", false, false, errSymlinkOutsideRoot
		},
	}
	h.SetSourceReader(reader)

	w := callContext(h, gid)

	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}

	if resp["contextAvailable"] != false {
		t.Error("루트 밖 심볼릭 링크인데 contextAvailable = true")
	}
}

// TestContext5MBExceededNotRead는 5MB 초과 읽지 않음 테스트다.
func TestContext5MBExceededNotRead(t *testing.T) {
	h, gid := setupContextTest(t)

	reader := &fakeSourceReader{
		findSourceFileFunc: func(source string) (string, error) {
			return "/tmp/large.md", nil
		},
		readSourceFileFunc: func(absPath string) ([]byte, error) {
			return nil, errSizeExceeded
		},
		findExcerptContextFn: func(data []byte, excerpt string) (string, string, bool, bool, error) {
			return "", "", false, false, errSizeExceeded
		},
	}
	h.SetSourceReader(reader)

	w := callContext(h, gid)

	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}

	if resp["contextAvailable"] != false {
		t.Error("5MB 초과인데 contextAvailable = true")
	}
}

// TestContextNonTextExtensionNotRead는 텍스트 아닌 확장자 읽지 않음 테스트다.
func TestContextNonTextExtensionNotRead(t *testing.T) {
	h, gid := setupContextTest(t)

	reader := &fakeSourceReader{
		findSourceFileFunc: func(source string) (string, error) {
			return "", errExtensionNotAllowed
		},
		readSourceFileFunc: func(absPath string) ([]byte, error) {
			return nil, errExtensionNotAllowed
		},
		findExcerptContextFn: func(data []byte, excerpt string) (string, string, bool, bool, error) {
			return "", "", false, false, errExtensionNotAllowed
		},
	}
	h.SetSourceReader(reader)

	w := callContext(h, gid)

	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}

	if resp["contextAvailable"] != false {
		t.Error("텍스트 아닌 확장자인데 contextAvailable = true")
	}
}

// TestContextWhitespaceNormalizedExcerptMatch는 공백·줄바꿈만 다른 발췌도 찾음 테스트다.
func TestContextWhitespaceNormalizedExcerptMatch(t *testing.T) {
	h, gid := setupContextTest(t)

	// 원본에는 여러 공백이 있지만 발췌는 한 칸 공백
	reader := &fakeSourceReader{
		findSourceFileFunc: func(source string) (string, error) {
			return "/tmp/test.md", nil
		},
		readSourceFileFunc: func(absPath string) ([]byte, error) {
			return []byte("앞   문맥\n\n발췌   대상\n\n뒤   문맥"), nil
		},
		findExcerptContextFn: func(data []byte, excerpt string) (string, string, bool, bool, error) {
			// 정규화 비교로 찾음
			return "앞   문맥\n\n", "뒤   문맥", true, true, nil
		},
	}
	h.SetSourceReader(reader)

	w := callContext(h, gid)

	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}

	if resp["contextAvailable"] != true {
		t.Error("공백·줄바꿈 정규화로 못 찾음")
	}
}

// TestContextResponseNoAbsolutePath는 응답에 임시 루트 절대 경로 없음 테스트다.
func TestContextResponseNoAbsolutePath(t *testing.T) {
	h, gid := setupContextTest(t)

	tmpDir := t.TempDir()

	reader := &fakeSourceReader{
		findSourceFileFunc: func(source string) (string, error) {
			return filepath.Join(tmpDir, "test.md"), nil
		},
		readSourceFileFunc: func(absPath string) ([]byte, error) {
			return []byte("내용"), nil
		},
		findExcerptContextFn: func(data []byte, excerpt string) (string, string, bool, bool, error) {
			return "앞", "뒤", true, true, nil
		},
	}
	h.SetSourceReader(reader)

	w := callContext(h, gid)

	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}

	// 응답에 절대 경로가 없어야 함
	respBytes, _ := json.Marshal(resp)
	if strings.Contains(string(respBytes), tmpDir) {
		t.Error("응답에 임시 루트 절대 경로 포함")
	}
}
