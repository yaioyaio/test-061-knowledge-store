// 지시 58 Y2 — 워커 환경 구성(buildEnv) 단위 테스트.
// 결정 D-44: 서버가 실제로 쓰는 노트 루트를 NOTES_ROOT로 항상 넘긴다.
//
// 배경: 서버 기본 노트 루트는 실행 폴더 기준이라 워커 기본값(저장소 루트 기준)과
// 다른 폴더를 볼 수 있었다. 서버 환경변수 VALUES 유무와 무관하게 주입값이 이겨야 한다.
// 값 자체는 출력하지 않는다 — 비교는 t.TempDir() 결과와 한다.

package ingestrunner

import (
	"path/filepath"
	"strings"
	"testing"
)

// envValue는 환경 문자열 목록에서 키의 값을 찾는다. 없으면 빈 문자열.
func envValue(env []string, key string) (string, bool) {
	for _, e := range env {
		if strings.HasPrefix(e, key+"=") {
			return strings.TrimPrefix(e, key+"="), true
		}
	}
	return "", false
}

// TestBuildEnvInjectsNotesRoot는 주입된 노트 루트가 NOTES_ROOT로 넘어가는지 확인한다.
func TestBuildEnvInjectsNotesRoot(t *testing.T) {
	tmp := t.TempDir()
	runner := NewExecRunner(Config{
		PythonBin: "python3",
		WorkerDir: "/tmp",
		Pool:      newFakePool(),
		Log:       testLogger(),
		NotesRoot: tmp,
	})

	env := runner.buildEnv()

	got, ok := envValue(env, "NOTES_ROOT")
	if !ok {
		t.Fatal("워커 환경에 NOTES_ROOT가 없음 — 지시 58 D-44: 항상 넘겨야 한다")
	}
	if got != tmp {
		t.Errorf("NOTES_ROOT = 주입값과 다름 (길이 %d vs %d)", len(got), len(tmp))
	}
	if !filepath.IsAbs(got) {
		t.Error("NOTES_ROOT가 절대 경로가 아님")
	}
}

// TestBuildEnvNotesRootOverridesServerEnv는 서버 환경변수가 있어도 주입값이 이기는지 확인한다.
func TestBuildEnvNotesRootOverridesServerEnv(t *testing.T) {
	injected := t.TempDir()
	// 서버 환경변수를 다른 임시 폴더로 둔다 — 주입값이 이겨야 한다.
	t.Setenv("NOTES_ROOT", t.TempDir())

	runner := NewExecRunner(Config{
		PythonBin: "python3",
		WorkerDir: "/tmp",
		Pool:      newFakePool(),
		Log:       testLogger(),
		NotesRoot: injected,
	})

	env := runner.buildEnv()

	got, ok := envValue(env, "NOTES_ROOT")
	if !ok {
		t.Fatal("워커 환경에 NOTES_ROOT가 없음")
	}
	if got != injected {
		t.Error("NOTES_ROOT가 서버 환경변수 값 — 주입값이 이겨야 한다 (지시 58 D-44)")
	}

	// 한 번만 들어 있어야 한다 — 중복은 워커에서 어느 쪽인지 불명확하게 만든다.
	count := 0
	for _, e := range env {
		if strings.HasPrefix(e, "NOTES_ROOT=") {
			count++
		}
	}
	if count != 1 {
		t.Errorf("NOTES_ROOT 항목 수 = %d, 기대 1", count)
	}
}

// TestBuildEnvWithoutNotesRoot는 주입이 없으면 기존 동작(환경변수 통과)인지 확인한다.
func TestBuildEnvWithoutNotesRoot(t *testing.T) {
	// 서버 환경변수를 정하고 주입은 비운다 — 통과만 해야 한다.
	serverRoot := t.TempDir()
	t.Setenv("NOTES_ROOT", serverRoot)

	runner := NewExecRunner(Config{
		PythonBin: "python3",
		WorkerDir: "/tmp",
		Pool:      newFakePool(),
		Log:       testLogger(),
	})

	env := runner.buildEnv()

	got, ok := envValue(env, "NOTES_ROOT")
	if !ok {
		t.Fatal("서버 환경변수 NOTES_ROOT가 통과되지 않음 — 기존 동작 유지")
	}
	if got != serverRoot {
		t.Error("NOTES_ROOT 값이 서버 환경변수와 다름")
	}
}

// TestBuildEnvKeepsAllowlist는 기존 통과 목록이 유지되는지 확인한다.
func TestBuildEnvKeepsAllowlist(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://test/test")
	t.Setenv("REPO_ROOT", t.TempDir())
	t.Setenv("PATH", "/usr/bin")
	t.Setenv("HOME", t.TempDir())
	// 통과 금지인 키 — 넘어가면 안 된다.
	t.Setenv("SECRET_NOT_ALLOWED", "x")

	runner := NewExecRunner(Config{
		PythonBin: "python3",
		WorkerDir: "/tmp",
		Pool:      newFakePool(),
		Log:       testLogger(),
	})

	env := runner.buildEnv()

	for _, key := range []string{"DATABASE_URL", "REPO_ROOT", "PATH", "HOME"} {
		if _, ok := envValue(env, key); !ok {
			t.Errorf("%s가 통과되지 않음", key)
		}
	}
	if _, ok := envValue(env, "SECRET_NOT_ALLOWED"); ok {
		t.Error("허용 목록에 없는 키가 통과됨")
	}
}
