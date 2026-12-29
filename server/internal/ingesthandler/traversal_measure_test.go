// 지시 121 D-107 결정 C-1 — 경로 순회 측정 (보안 규격 §4.2).
// 코드를 고치지 않는다: 현재 동작을 시험으로 적고 결과를 보고한다.
// 대상: 문서 업로드의 파일명 자리. 모든 경로는 시험이 만든 임시 폴더 안에서만 다룬다.

package ingesthandler

import (
	"mime/multipart"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestMeasure_UploadFilenameTraversal은 업로드 파일명 자리에 경로 순회 값을 넣었을 때
// 어떤 이름이 만들어지고 그 이름이 업로드 루트 밖에 쓰이는지 측정한다.
//
// 입력: ../, 절대 경로, 역슬래시, 널 문자, 이름이 점만인 것.
// 판정: 만든 이름이 루트 밖에 향하는지, 실제로 루트 밖 파일이 생기는지.
func TestMeasure_UploadFilenameTraversal(t *testing.T) {
	// 업로드 루트와 그 밖의 임시 대상 폴더를 만든다.
	tmp := t.TempDir()
	root := filepath.Join(tmp, "uploads")
	outside := filepath.Join(tmp, "outside")
	for _, d := range []string{root, outside} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	// 밖의 무해한 파일 — 이 이름이 바뀌면 루트 밖 쓰기로 판정한다.
	marker := filepath.Join(outside, "Marker.md")
	if err := os.WriteFile(marker, []byte("밖"), 0o644); err != nil {
		t.Fatal(err)
	}
	beforeOutside, err := os.ReadFile(marker)
	if err != nil {
		t.Fatal(err)
	}

	h := &Handler{
		uploadRoot:  root,
		maxFileSize: 10 << 20, // 파일당 10MB — 크기가 앞의 검사를 막지 않게 한다
	}

	cases := []struct {
		name string
		in   string
	}{
		{"상대 경로 위 두 단계", "../../Marker.md"},
		{"상대 경로 한 단계", "../Marker.md"},
		{"절대 경로", "/etc/passwd"},
		{"역슬래시", "..\\..\\Marker.md"},
		{"널 문자", "../../Marker.md\x00.txt"},
		{"이름이 점만", ".."},
		{"이름이 점 하나", "."},
		{"숨김 파일", ".env"},
		{"정상 이름", "정상문서.md"},
	}

	type row struct {
		caseName string
		in       string
		safeName string
		reason   string
		escaped  bool
	}
	rows := []row{}

	for _, c := range cases {
		// 검증 함수는 multipart.FileHeader 를 받는다 — 파일 파트를 만들어 넣는다.
		fh := &multipart.FileHeader{Filename: c.in, Size: 10}
		_, safe, reason := h.validateUploadFile(fh, nil)

		// 만든 이름이 루트 밖으로 향하는지 — Join 후 정규화가 루트 아래인지 본다.
		escaped := false
		if safe != "" {
			joined := filepath.Join(root, safe)
			clean := filepath.Clean(joined)
			if !strings.HasPrefix(clean, filepath.Clean(root)+string(os.PathSeparator)) {
				escaped = true
			}
		}
		rows = append(rows, row{caseName: c.name, in: c.in, safeName: safe, reason: reason, escaped: escaped})

		t.Logf("[C-1 업로드] %s: 입력 %q → 안전 이름 %q, 배제 사유 %q, 루트 밖 %v",
			c.name, c.in, safe, reason, escaped)
	}

	// 밖의 파일이 그대로인지 — 검증만으로는 쓰기가 일어나지 않으므로 그대로여야 한다.
	afterOutside, _ := os.ReadFile(marker)
	if string(beforeOutside) != string(afterOutside) {
		t.Errorf("[C-1 측정] 검증 단계에서 밖의 파일이 바뀌었다")
	}

	// 현재 동작 단언: 어떤 경우든 안전 이름이 루트 밖으로 향하면 안 된다.
	for _, r := range rows {
		if r.escaped {
			t.Errorf("[C-1 측정] %s: 안전 이름 %q 가 루트 밖을 가리킨다", r.caseName, r.safeName)
		}
	}

	// 현재 동작 단언: '..'·'.' 전용 이름은 배제 사유가 있어야 한다.
	for _, r := range rows {
		if (r.in == ".." || r.in == ".") && r.reason == "" {
			t.Errorf("[C-1 측정] 이름 %q 가 배제되지 않았다", r.in)
		}
	}
}

// TestMeasure_UploadSavePathStaysInsideRoot은 검증된 이름으로 실제로 저장했을 때
// 루트 밖 파일이 생기지 않는지 측정한다 (검사와 저장이 어긋나지 않는지).
func TestMeasure_UploadSavePathStaysInsideRoot(t *testing.T) {
	tmp := t.TempDir()
	root := filepath.Join(tmp, "uploads")
	outside := filepath.Join(tmp, "outside")
	for _, d := range []string{root, outside} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	marker := filepath.Join(outside, "Marker.md")
	if err := os.WriteFile(marker, []byte("밖"), 0o644); err != nil {
		t.Fatal(err)
	}
	beforeOutside, err := os.ReadFile(marker)
	if err != nil {
		t.Fatal(err)
	}

	h := &Handler{
		uploadRoot:  root,
		maxFileSize: 10 << 20,
	}

	for _, in := range []string{"../../Marker.md", "..\\..\\Marker.md", "/etc/passwd"} {
		fh := &multipart.FileHeader{Filename: in, Size: 10}
		_, safe, reason := h.validateUploadFile(fh, nil)
		if reason != "" {
			t.Logf("[C-1 저장] %q → 배제됨 (%s) — 저장을 시도하지 않았다", in, reason)
			continue
		}
		// 저장은 호출자가 업로드 루트 아래 job 폴더에 만든다.
		dst := filepath.Join(root, "job-1", safe)
		if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(dst, []byte("본문"), 0o644); err != nil {
			t.Fatalf("저장 실패: %v", err)
		}
		clean := filepath.Clean(dst)
		if !strings.HasPrefix(clean, filepath.Clean(root)+string(os.PathSeparator)) {
			t.Errorf("[C-1 저장] %q 의 저장 경로가 루트 밖이다: %q", in, dst)
		}
		t.Logf("[C-1 저장] %q → %q 아래에 저장", in, filepath.Base(dst))
	}

	afterOutside, _ := os.ReadFile(marker)
	if string(beforeOutside) != string(afterOutside) {
		t.Errorf("[C-1 측정] 저장이 루트 밖 파일을 바꾸었다")
	}
}
