// 지시 51 D-40 테스트 — 완전 삭제 경로에 파일 삭제 호출이 없는지 정적으로 확인한다.
//
// 확인: buckethandler 패키지의 소스에서 os.Remove / os.RemoveAll / os.RemoveAll 계열
// 호출이 0건이다. 완전 삭제는 파일을 '옮기기만' 하고, 보관 폴더 비우기는
// 사용자가 직접 한다 (문서에 명기). 마크다운 원본 보존(R-BKT-2)의 정적 보장이다.
//
// 이 검사는 소스 텍스트를 본다 — 실행 경로와 별개로 "삭제 코드를 넣지 않겠다"는
// 약속을 회귀로부터 지키기 위한 것이다.

package buckethandler

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// 금지하는 삭제 호출 — 완전 삭제 경로 어디에도 없어야 한다.
var forbiddenCallees = []string{
	"os.Remove",
	"os.RemoveAll",
	"syscall.Unlink",
}

// TestNoFileDeletionInBucketHandler는 이 패키지의 소스에 파일 삭제 호출이
// 없는지 AST 로 확인한다 (지시 51 금지 항목).
func TestNoFileDeletionInBucketHandler(t *testing.T) {
	dir := "."
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("패키지 디렉터리 읽기 실패: %v", err)
	}

	fset := token.NewFileSet()
	var violations []string

	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, ".go") {
			continue
		}
		// 테스트 파일은 제외한다 — 테스트는 임시 폴더 정리에만 쓴다.
		if strings.HasSuffix(name, "_test.go") {
			continue
		}

		file, err := parser.ParseFile(fset, name, nil, 0)
		if err != nil {
			t.Fatalf("구문 분석 실패 %s: %v", name, err)
		}

		ast.Inspect(file, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			sel, ok := call.Fun.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			pkg, ok := sel.X.(*ast.Ident)
			if !ok {
				return true
			}
			full := pkg.Name + "." + sel.Sel.Name
			for _, bad := range forbiddenCallees {
				if full == bad {
					pos := fset.Position(call.Pos())
					violations = append(violations,
						pos.String()+": "+full+" 호출")
				}
			}
			return true
		})
	}

	if len(violations) > 0 {
		t.Errorf("파일 삭제 호출이 발견됐다 — 완전 삭제는 파일을 옮기기만 한다:\n  %s",
			strings.Join(violations, "\n  "))
	}
}

// TestPurgeMovesNotDeletes는 실제 실행 뒤 원본 파일이 사라지지 않고
// 보관 폴더로 옮겨지는지 확인한다 (정적 검사의 실행 측 검증).
func TestPurgeMovesNotDeletes(t *testing.T) {
	f := newPurgeFixture(t, "archived")

	tok := f.firstToken(t)
	body := marshalPurgeBody(tok, f.name)
	if rec := f.purgeCall(t, body); rec.Code != 204 {
		t.Fatalf("실행 상태 = %d, 기대 204", rec.Code)
	}

	// 원위치에 없다 + 보관 폴더에 있다 — '옮겼다'이지 '지웠다'가 아니다.
	if _, err := os.Stat(f.storeFile); !os.IsNotExist(err) {
		t.Errorf("원위치 스토어 파일이 있다 (err=%v)", err)
	}
	archived := f.findArchived(t, bktFile(f.bucketID, ".rl"))
	if archived == "" {
		t.Fatal("보관 폴더에 스토어 파일이 없다")
	}

	// 보관 폴더 안의 파일 개수도 세어 본다 — 링크 기록까지 옮겨져야 한다.
	root := filepath.Join(f.storeDir, "purged")
	count := 0
	_ = filepath.Walk(root, func(path string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() {
			count++
		}
		return nil
	})
	if count != 2 {
		t.Errorf("보관 폴더 파일 수 = %d, 기대 2 (스토어 + 링크 기록)", count)
	}

	// 노트 원본 폴더는 그대로 — 손대지 않았어야 한다.
	if _, err := os.Stat(f.noteFile); err != nil {
		t.Errorf("노트 원본이 없다: %v — R-BKT-2 위반", err)
	}
}

// marshalPurgeBody는 2차 요청 본문을 만든다.
func marshalPurgeBody(tok, name string) string {
	return `{"confirmToken":"` + tok + `","bucketName":"` + name + `"}`
}
