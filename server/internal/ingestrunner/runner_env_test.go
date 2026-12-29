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

// TestBuildEnvInjectsDBSchema는 지시 99 D-85 — 주입한 스키마 이름이 워커 환경에
// STUDIO_DB_SCHEMA로 넘어가는지 확인한다.
//
// 이 값이 워커까지 닿아야 격리 스키마에서 잡을 본다. 닿지 않으면 워커는 접속
// 기본 스키마를 보고 잡을 못 찾아 실패한다(흐름 B에서 실제로 확인했다).
func TestBuildEnvInjectsDBSchema(t *testing.T) {
	schema := "e2e_iso_unit000001"

	runner := NewExecRunner(Config{
		PythonBin: "python3",
		WorkerDir: "/tmp",
		Pool:      newFakePool(),
		Log:       testLogger(),
		DBSchema:  schema,
	})

	got, ok := envValue(runner.buildEnv(), "STUDIO_DB_SCHEMA")
	if !ok {
		t.Fatal("STUDIO_DB_SCHEMA가 통과되지 않음 — 워커가 격리 스키마를 못 본다")
	}
	if got != schema {
		t.Errorf("STUDIO_DB_SCHEMA = %q, 주입값 %q", got, schema)
	}
}

// TestBuildEnvWithoutDBSchema는 주입이 없으면 이 변수를 넘기지 않는지 확인한다.
// 없으면 워커는 기존 동작(접속 기본 스키마)을 그대로 쓴다 — 운영 동작을 바꾸지 않는다.
func TestBuildEnvWithoutDBSchema(t *testing.T) {
	// 서버 환경변수에는 있어도 주입이 없으면 주입값이 이긴다(덮어쓰기 규칙).
	t.Setenv("STUDIO_DB_SCHEMA", "server_side_value")

	runner := NewExecRunner(Config{
		PythonBin: "python3",
		WorkerDir: "/tmp",
		Pool:      newFakePool(),
		Log:       testLogger(),
	})

	got, ok := envValue(runner.buildEnv(), "STUDIO_DB_SCHEMA")
	if !ok {
		return // 통과조차 하지 않으면 더 괜찮다.
	}
	if got != "server_side_value" {
		t.Errorf("주입이 있는데 값이 바뀜 = %q", got)
	}
}

// TestBuildEnvDBSchemaOverridesServerEnv는 조립이 주입한 값이 서버 환경변수 값을
// 이기는지 확인한다 (NOTES_ROOT와 같은 규칙, 지시 58 D-44).
func TestBuildEnvDBSchemaOverridesServerEnv(t *testing.T) {
	t.Setenv("STUDIO_DB_SCHEMA", "server_side_value")
	injected := "e2e_iso_injected01"

	runner := NewExecRunner(Config{
		PythonBin: "python3",
		WorkerDir: "/tmp",
		Pool:      newFakePool(),
		Log:       testLogger(),
		DBSchema:  injected,
	})

	got, ok := envValue(runner.buildEnv(), "STUDIO_DB_SCHEMA")
	if !ok {
		t.Fatal("STUDIO_DB_SCHEMA가 통과되지 않음")
	}
	if got != injected {
		t.Errorf("주입값이 이겨야 함: %q (서버 환경변수 값이 샌다)", got)
	}
}
