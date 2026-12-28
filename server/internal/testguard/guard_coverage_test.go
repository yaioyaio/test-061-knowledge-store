// 지시 81 (다) — 가드 누락 감시.
//
// 지시 78에서 만든 작업 폴더 가드(TestMain + testguard.Run)는 처음에 두 패키지에만
// 있었다. 새 패키지가 가드 없이 테스트를 갖는 일이 다시 생기면 그 패키지는 무방비다.
// 이 테스트는 server 폴더를 직접 걸어 _test.go가 있는데 testguard.Run 호출이 없는
// 패키지를 찾아 실패한다. go 파일을 문자열로 읽어 판정한다 — 외부 도구를 실행하지 않는다.
//
// 검사가 실제로 누락을 잡는지는 가짜 트리(임시 폴더)로 따로 증명한다 — 검사를 쓰기만
// 하고 타지 않은 채로 "통과"라고 우기지 않으려고다.
package testguard

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// TestEveryTestPackageHasGuard는 server 아래에서 _test.go가 있는데
// testguard.Run 호출이 없는 패키지가 없는지 본다.
func TestEveryTestPackageHasGuard(t *testing.T) {
	// 이 테스트는 server/internal/testguard 에서 실행된다 — 루트는 두 단계 위다.
	root, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		t.Fatalf("server 루트 경로 계산 실패: %v", err)
	}

	unguarded, err := findUnguarded(root)
	if err != nil {
		t.Fatalf("패키지 검사 실패: %v", err)
	}
	if len(unguarded) > 0 {
		t.Errorf("테스트는 있는데 작업 폴더 가드(testguard.Run)가 없는 패키지 %d개:", len(unguarded))
		for _, p := range unguarded {
			t.Errorf("  가드 없는 패키지: %s", p)
		}
		t.Errorf("고치는 법: 그 패키지에 zz_workdir_guard_test.go 를 넣고 " +
			"func TestMain(m *testing.M) { os.Exit(testguard.Run(m.Run)) } 를 넣는다. 예외 목록은 두지 않는다.")
	}
}

// TestFindUnguardedCatchesMissing는 검사가 실제로 누락을 잡는지 가짜 트리로 본다.
func TestFindUnguardedCatchesMissing(t *testing.T) {
	root := t.TempDir()

	// 1) 가드가 있는 패키지 — 잡히면 안 된다.
	writeFile(t, filepath.Join(root, "internal", "guarded", "x_test.go"),
		"package guarded\n\nfunc TestMain(m *testing.M) { os.Exit(testguard.Run(m.Run)) }\n")

	// 2) 가드 없는 패키지 — 잡혀야 한다.
	writeFile(t, filepath.Join(root, "internal", "bare", "y_test.go"),
		"package bare\n\nimport \"testing\"\n\nfunc TestNothing(t *testing.T) {}\n")

	// 3) 테스트가 없는 패키지 — 대상이 아니다.
	writeFile(t, filepath.Join(root, "internal", "notests", "z.go"),
		"package notests\n")

	// 4) testguard 자신 — 명시적 제외(지시 81 (나)). 여기선 가드 없이 둬도 잡히면 안 된다.
	writeFile(t, filepath.Join(root, "internal", "testguard", "w_test.go"),
		"package testguard\n\nfunc TestX(t *testing.T) {}\n")

	got, err := findUnguarded(root)
	if err != nil {
		t.Fatalf("검사 실패: %v", err)
	}
	want := []string{filepath.Join("internal", "bare")}
	if len(got) != len(want) || got[0] != want[0] {
		t.Errorf("찾은 패키지 = %v, 기대 %v (가드 있는 것·테스트 없는 것·testguard는 잡히지 않아야 함)", got, want)
	}
}

// findUnguarded는 root 아래에서 _test.go가 있는데 testguard.Run 호출이 없는
// 패키지의 상대 경로를 찾아 정렬해 돌려준다. 본 검사와 가짜 트리 검증이 같이 쓴다.
func findUnguarded(root string) ([]string, error) {
	var out []string
	err := filepath.Walk(root, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		if !info.IsDir() {
			return nil
		}
		if path != root {
			name := info.Name()
			if strings.HasPrefix(name, ".") || name == "node_modules" {
				return filepath.SkipDir
			}
		}
		// 이 패키지는 자기 자신을 검사하지 않는다 (지시 81 (나)의 명시적 제외).
		if path == filepath.Join(root, "internal", "testguard") {
			return filepath.SkipDir
		}
		guarded, hasTests, err := packageGuardState(path)
		if err != nil {
			return err
		}
		if hasTests && !guarded {
			rel, relErr := filepath.Rel(root, path)
			if relErr != nil {
				return relErr
			}
			out = append(out, rel)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Strings(out)
	return out, nil
}

// packageGuardState는 dir에 _test.go가 있는지와 그 디렉토리의 .go 파일 어딘가에
// testguard.Run 호출이 있는지를 본다 (문자열 판정 — 외부 도구 실행 없음).
func packageGuardState(dir string) (guarded bool, hasTests bool, err error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false, false, err
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".go") {
			continue
		}
		data, readErr := os.ReadFile(filepath.Join(dir, e.Name()))
		if readErr != nil {
			return false, false, readErr
		}
		if strings.HasSuffix(e.Name(), "_test.go") {
			hasTests = true
		}
		if strings.Contains(string(data), "testguard.Run(") {
			guarded = true
		}
	}
	return guarded, hasTests, nil
}

// writeFile은 테스트용 임시 트리에 파일을 쓴다.
func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o750); err != nil {
		t.Fatalf("폴더 생성 실패: %v", err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatalf("파일 생성 실패: %v", err)
	}
}
