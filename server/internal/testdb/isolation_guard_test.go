// 지시 95 (라) — 격리 스키마 사용 검사.
//
// 단위 테스트가 개발 스키마(public)를 직접 쓰면 패키지가 병렬로 돌 때 서로의 행을
// 보고 상태가 바뀐다. v0.93·v0.94의 버킷 수 경합, v0.112의 마이그레이션 상태 경합이
// 그 뿌리였다. 고친 뒤에도 새 테스트가 같은 방식으로 쓰면 같은 간헐 실패가 다시 나온다.
//
// 이 검사는 그 재발막이다: server/internal 아래 _test.go 에서 환경변수로 접속
// 설정을 만들어 풀을 직접 여는 코드를 찾고, 그 파일이 internal/testdb 를 쓰지
// 않으면 실패한다. go 파일을 문자열로 읽어 판정한다 — 외부 도구를 실행하지 않는다.
//
// 예외 목록을 두지 않는다. 다만 cmd/studio(통합 흐름 A~F)는 이 검사의 대상이
// 아니다 — 그 흐름은 아직 개발 스키마를 쓴다와 다음 지시에서 없앨 한 곳이다.
// 검사가 internal 아래만 보는 것이 그 사실의 표현이다.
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
	// 이 테스트는 server/internal/testdb 에서 실행된다 — server 루트는 두 단계 위다.
	root, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		t.Fatalf("server 루트 경로 계산 실패: %v", err)
	}
	internalDir := filepath.Join(root, "internal")

	bad, err := findDirectPoolTests(internalDir)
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

// mustServerRoot는 internal의 상위(server)를 돌려준다.
func mustServerRoot(internalDir string) string {
	return filepath.Dir(internalDir)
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

// TestGuardIgnoresCmdStudio는 검사가 internal 밖(cmd)을 보지 않는지 확인한다.
// 흐름 A~F 는 아직 개발 스키마를 쓴다 — 그 사실은 검사의 범위 표현이다.
func TestGuardIgnoresCmdStudio(t *testing.T) {
	root := t.TempDir()
	cmdDir := filepath.Join(root, "server", "cmd", "studio")
	if err := os.MkdirAll(cmdDir, 0o755); err != nil {
		t.Fatalf("폴더 생성 실패: %v", err)
	}
	// 검사가 훑을 internal 도 만들어 둔다 (빈 폴더 — 잡힐 것이 없는 상태).
	if err := os.MkdirAll(filepath.Join(root, "server", "internal"), 0o755); err != nil {
		t.Fatalf("폴더 생성 실패: %v", err)
	}
	body := "package main\n\nimport (\n\t\"os\"\n\n\t\"github.com/jackc/pgx/v5/pgxpool\"\n)\n\n" +
		"func e2ePool() { pool, _ := pgxpool.New(context.Background(), os.Getenv(\"DATABASE_URL\")); _ = pool }\n"
	if err := os.WriteFile(filepath.Join(cmdDir, "e2e_harness_test.go"), []byte(body), 0o644); err != nil {
		t.Fatalf("파일 쓰기 실패: %v", err)
	}

	// 검사는 internal 디렉토리를 인자로 받는다 — cmd 는 전달되지 않는다.
	got, err := findDirectPoolTests(filepath.Join(root, "server", "internal"))
	if err != nil {
		t.Fatalf("검사 실패: %v", err)
	}
	if len(got) != 0 {
		t.Errorf("internal 에 없는 cmd 의 파일이 잡혔다: %v", got)
	}
}
