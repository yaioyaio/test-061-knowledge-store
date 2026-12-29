// 지시 100 D-86 (라) — 오류 코드 상수의 쓰임 검사.
//
// 왜 필요한가: 명세 §2.4 오류 코드 표에 있는 코드가 실제로 아무 데서도
// 내지 않는 일이 지시 99 에서 드러났다. 표에는 4개가 있었으나 코드가
// 내는 것은 그중 하나도 아니었고, 표를 읽는 사람에겐 그 구별이 없었다.
//
// 이 검사는 그 재발막이다: 이 패키지의 Code 상수 각각이 두 곳 중 하나에
// 속해야 한다 —
//
//	① 테스트가 아닌 코드에서 실제로 내보낸다(problem.New 로 쓰인다), 또는
//	② 예약 목록에 이름이 있다.
//
// 어느 쪽도 아니면 실패한다. 예약 목록을 비우지 않는 이유는 표의 이름
// 자리를 보존해서 같은 뜻에 다른 이름을 다시 쓰지 않으려고서다.
//
// 판정 방식: go 파일을 문자열로 읽어 problem.New(problem.Code…) 형태를
// 찾는다. 외부 도구를 실행하지 않는다 — 이 검사는 이 패키지 단독으로 돌아야 한다.
package problem

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// reservedCodes 는 현재 내는 연산이 없는 예약 코드다.
// 명세 §2.4 의 '예약 — 현재 내는 연산 없음' 과 같은 목록이어야 한다.
//
// 한 개라도 실제 코드로 쓰이기 시작하면 이 목록에서 지우고 명세 표의
// 해당 행에서도 '예약' 표시를 옮긴다 — 그래야 표와 코드가 함께 간다.
var reservedCodes = map[string]bool{
	// 지시 24 D-6 로 501 을 내던 연산이 모두 실제 구현으로 바뀌었다.
	"not-implemented": true,
	// 동시 접속 1명 제한은 사용자 결정 사항이라 구현하지 않는다(지시 100 D-86).
	"single-user-locked": true,
	// 이 서버는 요청 안에서 LLM 을 바로 부르는 연산이 없다 — 추출은 전부
	// 워커(자식 프로세스)가 하고, 요청 중에는 주소 확인만 한다(지시 100 D-86).
	"llm-backend-unavailable": true,
}

// TestErrorCodeConstantsAreUsedOrReserved 는 상수 전부의 쓰임을 확인한다.
func TestErrorCodeConstantsAreUsedOrReserved(t *testing.T) {
	// 이 패키지의 소스에서 상수 선언을 뽑는다.
	consts := declaredConstants(t)
	if len(consts) == 0 {
		t.Fatal("오류 코드 상수를 하나도 찾지 못함 — 검사 대상을 잃었다")
	}

	used := emittedCodes(t)

	var unused, unknown []string
	for name, value := range consts {
		if used[value] {
			// 실제로 내보낸다 — 예약 목록에 있으면 두 군데에 적힌 셈이다.
			if reservedCodes[value] {
				unknown = append(unknown, name+" ("+value+"): 쓰이는데 예약 목록에도 있음")
			}
			continue
		}
		if !reservedCodes[value] {
			unused = append(unused, name+" ("+value+")")
		}
	}

	if len(unused) > 0 {
		sort.Strings(unused)
		t.Errorf("어디에서도 내지 않으면서 예약 목록에도 없는 오류 코드 %d개:", len(unused))
		for _, s := range unused {
			t.Errorf("  %s", s)
		}
		t.Errorf("고치는 법: 그 코드를 내는 연산을 추가하거나, 없다면 reservedCodes 에 " +
			"이유를 적고 명세 §2.4 표에 '예약 — 현재 내는 연산 없음'으로 표시한다.")
	}
	if len(unknown) > 0 {
		sort.Strings(unknown)
		t.Errorf("쓰이면서 예약 목록에도 있는 코드 %d개:", len(unknown))
		for _, s := range unknown {
			t.Errorf("  %s", s)
		}
		t.Errorf("고치는 법: reservedCodes 에서 지우고 명세 표에서 '예약' 표시를 옮긴다.")
	}
}

// declaredConstants 는 이 패키지의 코드 상수 이름 → 문자열 값 사원을 돌려준다.
func declaredConstants(t *testing.T) map[string]string {
	t.Helper()
	data, err := os.ReadFile("problem.go")
	if err != nil {
		t.Fatalf("문제 파일 읽기 실패: %v", err)
	}
	out := map[string]string{}
	for _, line := range strings.Split(string(data), "\n") {
		trimmed := strings.TrimSpace(line)
		if !strings.HasPrefix(trimmed, "Code") {
			continue
		}
		// 이름 = "값" 형태만 본다.
		eq := strings.Index(trimmed, "=")
		if eq < 0 {
			continue
		}
		name := strings.TrimSpace(trimmed[:eq])
		rest := strings.TrimSpace(trimmed[eq+1:])
		if !strings.HasPrefix(rest, `"`) {
			continue
		}
		end := strings.Index(rest[1:], `"`)
		if end < 0 {
			continue
		}
		out[name] = rest[1 : 1+end]
	}
	return out
}

// emittedCodes 는 테스트가 아닌 코드에서 problem.New 로 내보내는 값 집합이다.
func emittedCodes(t *testing.T) map[string]bool {
	t.Helper()
	out := map[string]bool{}

	// 이 패키지의 상수 선언을 값으로 바꾼다 (이름 → 값).
	consts := declaredConstants(t)

	root, err := filepath.Abs("..")
	if err != nil {
		t.Fatalf("server 경로 계산 실패: %v", err)
	}

	err = filepath.Walk(root, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		if info.IsDir() {
			if info.Name() == "node_modules" || info.Name() == ".git" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		data, rerr := os.ReadFile(path)
		if rerr != nil {
			return rerr
		}
		src := string(data)
		// problem.New( 가 있는 파일에서만 상수 이름을 찾는다 —
		// 이름만 언급하는 주석·문서를 오판하지 않으려고.
		if !strings.Contains(src, "problem.New(") {
			return nil
		}
		for name := range consts {
			if strings.Contains(src, "problem."+name) {
				out[consts[name]] = true
			}
		}
		return nil
	})
	if err != nil {
		t.Fatalf("검사 순회 실패: %v", err)
	}
	return out
}
