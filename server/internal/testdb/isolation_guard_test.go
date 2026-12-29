// 지시 95 (라) — 격리 스키마 사용 검사. 지시 99 (나) 로 cmd/studio 까지 확장.
//
// 단위 테스트가 개발 스키마(public)를 직접 쓰면 패키지가 병렬로 돌 때 서로의 행을
// 보고 상태가 바뀐다. v0.93·v0.94의 버킷 수 경합, v0.112의 마이그레이션 상태 경합이
// 그 뿌리였다. 고친 뒤에도 새 테스트가 같은 방식으로 쓰면 같은 간헐 실패가 다시 나온다.
//
// 이 검사는 그 재발막이다: server 아래 _test.go 에서 환경변수로 접속 설정을 만들어
// 풀을 직접 여는 코드를 찾고, 그 파일이 internal/testdb 를 쓰지 않으면 실패한다.
// go 파일을 문자열로 읽어 판정한다 — 외부 도구를 실행하지 않는다.
//
// 지시 99 로 대상이 internal 하나에서 internal + cmd/studio 로 넓었다.
// 예전에는 "cmd/studio 는 아직 개발 스키마를 쓴다"는 이유로 검사 밖이었는데,
// 그 흐름이 격리로 옮겨가면서 그 이유가 사라졌다 — 이제 그 자리에 검사가 선다.
// 검사 범위를 줄이는 방향의 예외는 두지 않는다.
//
// 검사가 실제로 잡는지는 가짜 트리(임시 폴더)로 따로 증명한다 — 검사를 쓰기만 하고
// 타지 않은 채로 "통과"라고 우기지 않으려고다.
package testdb

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// 환경변수에서 접속 설정을 읽어 풀을 여는 흔적. 둘 중 하나라도 있으면 직접 생성으로 본다.
var directPoolMarkers = []string{
	`os.Getenv("DATABASE_URL")`,
	`pgxpool.New(`,
	`pgxpool.NewWithConfig(`,
	`pgxpool.ParseConfig(`,
}

// TestInternalTestsUseIsolatedSchema는 internal 아래 테스트가 모두 testdb를 쓰는지 본다.
func TestInternalTestsUseIsolatedSchema(t *testing.T) {
	root := guardServerRoot(t)

	bad, err := findDirectPoolTests(filepath.Join(root, "internal"))
	if err != nil {
		t.Fatalf("검사 실패: %v", err)
	}
	if len(bad) > 0 {
		t.Errorf("개발 스키마에 직접 붙는 테스트 파일 %d개:", len(bad))
		for _, p := range bad {
			t.Errorf("  직접 풀 생성: %s", p)
		}
		t.Errorf("고치는 법: 그 파일의 풀 만들이를 testdb.NewIsolated(t)(또는 NewIsolatedE)로 바꾼다. " +
			"접속 문자열을 조립하는 코드는 테스트에 남기지 않는다. 예외 목록은 두지 않는다.")
	}
}

// TestCmdStudioTestsUseIsolatedSchema는 cmd/studio(통합 흐름)가 같은 규칙을
// 지키는지 본다 (지시 99 (나)).
//
// 지시 95 에서는 이 폴더를 검사 밖으로 두었다 — 흐름이 아직 개발 스키마를 썼기
// 때문이다. 지시 99 로 전부 격리 스키마로 옮겼으므로 이제 여기서 걸린다.
// 격리로 옮긴 뒤 새 테스트가 개발 스키마에 직접 붙으면 병렬 실행의 경합이
// 다시 생기고, 무엇보다 마이그레이션이 하나 늘 때마다 개발 DB 를 손대지 않고는
// 관문을 통과할 수 없다는 문제가 되살아난다 — 그 문제가 지시 98·99 의 뿌리였다.
func TestCmdStudioTestsUseIsolatedSchema(t *testing.T) {
	root := guardServerRoot(t)

	bad, err := findDirectPoolTests(filepath.Join(root, "cmd", "studio"))
	if err != nil {
		t.Fatalf("검사 실패: %v", err)
	}
	if len(bad) > 0 {
		t.Errorf("개발 스키마에 직접 붙는 흐름 테스트 파일 %d개:", len(bad))
		for _, p := range bad {
			t.Errorf("  직접 풀 생성: %s", p)
		}
		t.Errorf("고치는 법: 풀 만들이를 e2eIsolatedPool(t)(= testdb.NewIsolatedWithName)로 바꾼다. " +
			"개발 스키마의 행 수를 세는 증적은 testdb.PublicRowCountT 가 받는다 — " +
			"흐름 테스트에서 접속 문자열을 조립하지 않는다. 예외 목록은 두지 않는다.")
	}
}

// guardServerRoot는 이 테스트 패키지에서 server 루트 경로를 계산한다.
// 이 파일은 server/internal/testdb 에 있다 — 두 단계 위가 server 다.
func guardServerRoot(t *testing.T) string {
	t.Helper()
	root, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		t.Fatalf("server 루트 경로 계산 실패: %v", err)
	}
	return root
}

// findDirectPoolTests는 dir 아래 _test.go 중 환경변수로 풀을 직접 열고
// testdb를 쓰지 않는 파일 목록을 정렬해 돌려준다.
func findDirectPoolTests(dir string) ([]string, error) {
	var out []string
	err := filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			// 검사 대상 패키지 자신은 제외다 — 이 파일이 표식을 포함한다.
			if filepath.Base(path) == "testdb" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, "_test.go") {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		src := string(data)
		direct := false
		for _, marker := range directPoolMarkers {
			if strings.Contains(src, marker) {
				direct = true
				break
			}
		}
		if !direct {
			return nil
		}
		if strings.Contains(src, `"github.com/yaioyaio/knowledge-studio/server/internal/testdb"`) {
			return nil
		}
		rel, rerr := filepath.Rel(mustServerRoot(dir), path)
		if rerr != nil {
			rel = path
		}
		out = append(out, filepath.ToSlash(rel))
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Strings(out)
	return out, nil
}

// mustServerRoot는 주어진 폴더에서 server 루트(go.mod 있는 곳)를 올려다 찾아
// 돌려준다.
//
// 예전에는 인자의 바로 위 한 칸을 그냥 server 라고 생각했다 — internal 을 넘기면
// 맞았지만 cmd/studio(두 단계 아래)를 넘기면 표시 경로가 'studio/...'로 잘못
// 나왔다. 지시 99 로 검사 범위가 넓어지며 드러난 자리다.
// 못 찾으면 인자 자신을 돌려준다 — 표시 경로일 뿐 판정에는 영향이 없다.
func mustServerRoot(dir string) string {
	d := dir
	for i := 0; i < 6; i++ {
		if _, err := os.Stat(filepath.Join(d, "go.mod")); err == nil {
			return d
		}
		parent := filepath.Dir(d)
		if parent == d {
			break
		}
		d = parent
	}
	return dir
}

// TestGuardCatchesDirectPool는 검사가 실제로 잡는지 증명한다 (가짜 트리).
// 임시 폴더에 나쁜 파일 두 개와 좋은 파일 하나를 만들고, 앞의 둘만 잡히는지 본다.
func TestGuardCatchesDirectPool(t *testing.T) {
	root := t.TempDir()
	serverDir := filepath.Join(root, "server")
	internalDir := filepath.Join(serverDir, "internal")

	write := func(pkg, name, body string) {
		d := filepath.Join(internalDir, pkg)
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatalf("폴더 생성 실패: %v", err)
		}
		if err := os.WriteFile(filepath.Join(d, name), []byte(body), 0o644); err != nil {
			t.Fatalf("파일 쓰기 실패: %v", err)
		}
	}

	// 가짜 트리에도 server 루트 표시(go.mod)를 심는다 — 없으면 표시 경로 계산이
	// 폴백으로 떨어진다(실제 트리와 다른 경로가 나온다).
	if err := os.MkdirAll(serverDir, 0o755); err != nil {
		t.Fatalf("폴더 생성 실패: %v", err)
	}
	if err := os.WriteFile(filepath.Join(serverDir, "go.mod"), []byte("module fake\n"), 0o644); err != nil {
		t.Fatalf("go.mod 쓰기 실패: %v", err)
	}

	// 나쁜 하나: 환경변수로 풀을 직접 연다 (testdb 미사용).
	write("badpkg", "bad_test.go",
		"package badpkg\n\nimport (\n\t\"os\"\n\n\t\"github.com/jackc/pgx/v5/pgxpool\"\n)\n\n"+
			"func setup() {\n\tpool, _ := pgxpool.New(context.Background(), os.Getenv(\"DATABASE_URL\"))\n\t_ = pool\n}\n")
	// 나쁜 둘: 파싱만 해도 직접 생성이다.
	write("badpkg2", "bad2_test.go",
		"package badpkg2\n\nimport \"github.com/jackc/pgx/v5/pgxpool\"\n\n"+
			"func cfg() { _ = pgxpool.ParseConfig(\"x\") }\n")
	// 좋은 하나: 격리 스키마 도우미를 쓴다.
	write("goodpkg", "good_test.go",
		"package goodpkg\n\nimport \"github.com/yaioyaio/knowledge-studio/server/internal/testdb\"\n\n"+
			"var _ = testdb.SchemaPrefix\n")

	got, err := findDirectPoolTests(internalDir)
	if err != nil {
		t.Fatalf("검사 실패: %v", err)
	}
	want := []string{"internal/badpkg/bad_test.go", "internal/badpkg2/bad2_test.go"}
	if len(got) != len(want) {
		t.Fatalf("잡은 파일 = %v, 기대 %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("잡은 파일 = %v, 기대 %v", got, want)
		}
	}
}

// TestGuardCatchesCmdStudio는 검사가 cmd/studio 도 잡는지 증명한다 (지시 99 (나)).
//
// 지시 95 의 대응 검사(TestGuardIgnoresCmdStudio)는 "cmd 는 안 본다"를 확인하는
// 검사였다. 흐름이 격리로 옮겨가며 그 주장을 뒤집었다 — 같은 가짜 트리로
// 이제 "cmd/studio 의 직접 풀 생성을 잡는다"를 확인한다.
func TestGuardCatchesCmdStudio(t *testing.T) {
	root := t.TempDir()
	serverDir := filepath.Join(root, "server")
	cmdDir := filepath.Join(serverDir, "cmd", "studio")
	if err := os.MkdirAll(cmdDir, 0o755); err != nil {
		t.Fatalf("폴더 생성 실패: %v", err)
	}
	// 검사가 훑을 internal 도 만들어 둔다 (빈 폴더 — 잡힐 것이 없는 상태).
	if err := os.MkdirAll(filepath.Join(serverDir, "internal"), 0o755); err != nil {
		t.Fatalf("폴더 생성 실패: %v", err)
	}
	// 가짜 트리에도 server 루트 표시(go.mod)를 심는다.
	if err := os.WriteFile(filepath.Join(serverDir, "go.mod"), []byte("module fake\n"), 0o644); err != nil {
		t.Fatalf("go.mod 쓰기 실패: %v", err)
	}

	// 나쁜 하나: 흐름 테스트가 풀을 직접 연다.
	body := "package main\n\nimport (\n\t\"os\"\n\n\t\"github.com/jackc/pgx/v5/pgxpool\"\n)\n\n" +
		"func e2ePool() { pool, _ := pgxpool.New(context.Background(), os.Getenv(\"DATABASE_URL\")); _ = pool }\n"
	if err := os.WriteFile(filepath.Join(cmdDir, "e2e_harness_test.go"), []byte(body), 0o644); err != nil {
		t.Fatalf("파일 쓰기 실패: %v", err)
	}
	// 좋은 하나: 격리 도우미를 쓴다 — 잡히면 안 된다.
	good := "package main\n\nimport \"github.com/yaioyaio/knowledge-studio/server/internal/testdb\"\n\n" +
		"var _ = testdb.SchemaPrefix\n"
	if err := os.WriteFile(filepath.Join(cmdDir, "good_test.go"), []byte(good), 0o644); err != nil {
		t.Fatalf("파일 쓰기 실패: %v", err)
	}

	got, err := findDirectPoolTests(cmdDir)
	if err != nil {
		t.Fatalf("검사 실패: %v", err)
	}
	want := []string{"cmd/studio/e2e_harness_test.go"}
	if len(got) != len(want) {
		t.Fatalf("잡은 파일 = %v, 기대 %v", got, want)
	}
	if got[0] != want[0] {
		t.Fatalf("잡은 파일 = %v, 기대 %v", got, want)
	}
}
