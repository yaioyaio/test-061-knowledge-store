// 지시 124 D-110 결정 3 — 워커 환경변수 통과 목록 검사.
//
// 왜 필요한가: 실행기(ExecRunner.buildEnv)는 허용 목록에 있는 환경변수만
// 워커 프로세스로 넘기고 나머지는 조용히 버린다. 워커가 새 환경변수를 읽기
// 시작했는데 이 목록에 넣는 것을 잊으면 워커는 값을 받지 못하고 기본값으로
// 조용히 돈다 — 지시 99 에서 PGOPTIONS 가 그렇게 사라져 한 번 헤맸다.
//
// 이 검사는 워커 소스(ingest/studio_ingest 의 .py — 시험 폴더 제외)를 읽어
// os.environ.get("이름")·os.environ["이름"]·os.getenv("이름") 꼴로 읽는
// 이름을 전부 모으고, 그 이름이 전부 허용 목록에 있는지 본다.
// 목록은 시험이 베껴 쓰지 않고 실행기가 쓰는 같은 자료(workerEnvAllowlist)를 읽는다.
//
// 반대 방향(목록에 있는데 워커가 안 읽는 것)은 실패로 삼지 않는다 —
// PATH·HOME 은 파이썬과 하위 도구가 쓴다 (결정 4).
package ingestrunner

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// TestWorkerEnvAllowlistCoversWorkerReads 는 워커가 읽는 환경변수가
// 전부 실행기 허용 목록에 있는지 검사한다.
func TestWorkerEnvAllowlistCoversWorkerReads(t *testing.T) {
	workerDir, err := filepath.Abs("../../../ingest/studio_ingest")
	if err != nil {
		t.Fatalf("워커 경로 계산 실패: %v", err)
	}
	files, err := filepath.Glob(filepath.Join(workerDir, "*.py"))
	if err != nil {
		t.Fatalf("워커 소스 glob 실패: %v", err)
	}
	if len(files) == 0 {
		t.Fatal("워커 소스 .py 파일을 하나도 찾지 못함 — 검사 대상을 잃었다")
	}

	// 읽는 꼴 세 가지. 이름은 문자열 리터럴이어야 정적으로 알 수 있다.
	literal := regexp.MustCompile(`os\.environ\.get\(\s*"([^"]+)"`)
	bracket := regexp.MustCompile(`os\.environ\[\s*"([^"]+)"\s*\]`)
	getenv := regexp.MustCompile(`os\.getenv\(\s*"([^"]+)"`)
	// 이름이 리터럴이 아닌 읽기 — 정적으로 알 수 없으므로 따로 잡아 실패시킨다.
	nonLiteral := regexp.MustCompile(`os\.(?:environ\.get|getenv)\(\s*[^"\s)]`)
	bracketNonLiteral := regexp.MustCompile(`os\.environ\[\s*[^"\s]]`)

	readNames := map[string]bool{}
	unknownReads := []string{}

	for _, f := range files {
		data, rerr := os.ReadFile(f)
		if rerr != nil {
			t.Fatalf("워커 소스 읽기 실패: %v", rerr)
		}
		name := filepath.Base(f)

		for _, re := range []*regexp.Regexp{literal, bracket, getenv} {
			for _, m := range re.FindAllStringSubmatch(string(data), -1) {
				readNames[m[1]] = true
			}
		}
		// 리터럴이 아닌 읽기가 있으면 정적으로 알 수 없다 — 검사할 수 없으므로 실패한다.
		for _, re := range []*regexp.Regexp{nonLiteral, bracketNonLiteral} {
			for _, m := range re.FindAllString(string(data), -1) {
				// 리터럴로 읽는 것과 겹치지 않는 것만 남긴다.
				if strings.Contains(m, `("`) {
					continue
				}
				unknownReads = append(unknownReads, name+": "+m)
			}
		}
	}

	if len(readNames) == 0 {
		t.Fatal("워커가 읽는 환경변수를 하나도 찾지 못함 — 정규식이 어긋났을 수 있다")
	}

	// 정적으로 알 수 없는 읽기가 있으면 이 검사가 대상을 놓친다 — 실패로 본다.
	if len(unknownReads) > 0 {
		sort.Strings(unknownReads)
		for _, u := range unknownReads {
			t.Errorf("정적으로 알 수 없는 환경변수 읽기 — 이름을 상수로 바꾸거나 검사할 수 있게 고쳐야 한다: %s", u)
		}
	}

	// 목록에 없는 이름이 하나라도 있으면 워커가 그 값을 받지 못한다.
	var missing []string
	for n := range readNames {
		if !workerEnvAllowlist[n] {
			missing = append(missing, n)
		}
	}
	sort.Strings(missing)

	names := make([]string, 0, len(readNames))
	for n := range readNames {
		names = append(names, n)
	}
	sort.Strings(names)
	t.Logf("[지시 124 검사] 워커가 읽는 환경변수 %d개: %s", len(names), strings.Join(names, ", "))
	t.Logf("[지시 124 검사] 실행기 허용 목록 %d개", len(workerEnvAllowlist))

	if len(missing) > 0 {
		for _, n := range missing {
			t.Errorf("워커가 읽는 %s 가 실행기 허용 목록에 없다 — 워커는 이 값을 받지 못한다", n)
		}
		t.Errorf("고치는 법: runner.go 의 workerEnvAllowlist 에 그 이름을 넣는다 (동작 변경 없음).")
	}
}

// TestWorkerEnvAllowlistKeepsRuntimeVars 는 결정 4 의 반대 방향을 기록한다 —
// 목록에 있는데 워커 소스가 읽지 않는 이름이 있어도 통과해야 한다.
// 새 목록 항목이 의도한 것인지 확인하는 표시로 남긴다 (실패시키지 않는다).
func TestWorkerEnvAllowlistKeepsRuntimeVars(t *testing.T) {
	workerDir, err := filepath.Abs("../../../ingest/studio_ingest")
	if err != nil {
		t.Fatalf("워커 경로 계산 실패: %v", err)
	}
	data, rerr := os.ReadFile(filepath.Join(workerDir, "worker.py"))
	if rerr != nil {
		t.Fatalf("워커 소스 읽기 실패: %v", err)
	}
	if !strings.Contains(string(data), "os.environ") {
		t.Fatal("워커 소스에서 os.environ 읽기를 찾지 못함 — 검사 대상을 잃었다")
	}

	// 목록 항목 수를 고정하지 않는다 — 새 값이 들어와도 실패하지 않는다.
	// 대신 최소한 실행기가 반드시 통과시켜야 하는 것이 있는지 확인한다.
	for _, must := range []string{"DATABASE_URL", "PATH"} {
		if !workerEnvAllowlist[must] {
			t.Errorf("허용 목록에 %s 가 없다 — 실행기가 워커에 넘기지 않는다", must)
		}
	}
	t.Logf("[지시 124 검사] 반대 방향(목록만 있고 워커가 안 읽음)은 실패로 삼지 않는다 — PATH·HOME 은 하위 도구가 쓴다")
}
