// Package testguard는 테스트가 패키지 폴더(실제 작업 폴더)에 파일·폴더를 남기지
// 않았는지 검사한다 (지시 78 D-64).
//
// 왜 필요한가: 테스트가 상대 경로를 넘기면 그건 실행 폴더 기준이 된다. go test는
// 각 패키지의 소스 폴더에서 실행되므로 빈 경로나 기본값을 그대로 넘기면 패키지
// 폴더에 파일·폴더가 생긴다. 실제로 서버 패키지에 ws-local/notes 가 생겼고,
// 그 잔여물이 다른 실행의 상태까지 바꾼다(지시 77의 중복 링크 409가 그런 종류다).
// 코딩 규칙은 '테스트는 임시 폴더만 쓴다'고 정하지만 지키지 않으면 아무도 모른다 —
// 그래서 남긴 테스트를 실패시킨다.
//
// 이 패키지는 테스트에서만 쓴다 (서버 코드는 import하지 않는다).
package testguard

import (
	"fmt"
	"os"
	"sort"
)

// Guard는 패키지 폴더의 최상위 항목 변화를 검사한다.
//
// 사용법은 패키지의 TestMain 에서:
//
//	func TestMain(m *testing.M) { os.Exit(testguard.Run(m)) }
//
// m.Run() 전에 현재 폴더의 항목 이름을 읽고, 뒤에 다시 읽어 새로 생긴 항목을
// 표준 오류에 싣고 종료 코드 1로 끝낸다. 테스트가 통과했어도 그렇다 — 통과했지만
// 패키지 폴더를 더럽혔다면 그건 실패다.
//
// 새로 생긴 항목은 지우지 않는다. 원인 테스트가 임시 폴더를 쓰도록 고치는 것이 답이고,
// 가드가 지우면 원인이 숨겨진다. 예외 목록도 두지 않는다.
type Guard struct {
	dir    string
	before []string
}

// New는 dir(빈 값이면 현재 폴더)의 항목 이름을 읽어 검사기를 돌려준다.
// 폴더를 읽을 수 없으면 오류를 돌려준다 — 검사를 못 하는 상태로 넘어가지 않게 하려고다.
func New(dir string) (*Guard, error) {
	if dir == "" {
		dir = "."
	}
	names, err := listNames(dir)
	if err != nil {
		return nil, err
	}
	return &Guard{dir: dir, before: names}, nil
}

// Check는 현재 폴더의 항목 이름과 처음 읽은 목록을 비교해 새로 생긴 항목을 돌려준다.
// 폴더를 다시 읽을 수 없으면 오류를 돌려준다.
func (g *Guard) Check() ([]string, error) {
	after, err := listNames(g.dir)
	if err != nil {
		return nil, err
	}
	return added(g.before, after), nil
}

// Run은 m을 실행하고 패키지 폴더에 새로 생긴 항목이 없으면 m의 종료 코드를,
// 새로 생겼으면 표준 오류에 그 목록을 싣고 1을 돌려준다.
//
// 순서가 중요하다: 시작 목록을 읽은 뒤에 m을 실행한다. 뒤집으면 m이 만든 항목을
// 시작 목록에 이미 포함시켜 아무것도 잡히지 않는다(지시 78 D-64 가드 요건).
//
// 종료 코드는 호출자가 os.Exit 에 넘긴다. 이 함수는 실패해도 항목을 지우지 않는다.
func Run(m func() int) int {
	before, err := listNames("")
	if err != nil {
		fmt.Fprintf(os.Stderr, "testguard: 패키지 폴더 검사 실패(시작 목록): %v\n", err)
		return 1
	}

	code := m()

	// 등록해 둔 확인을 먼저 부른다 (지시 94 (나)). 폴더 검사보다 앞에 둔다 —
	// 확인이 폴더에 영향을 줄 수 있는 확인도 있으므로 순서를 보장한다.
	if err := runAfter(); err != nil {
		fmt.Fprintf(os.Stderr, "testguard: 테스트 종료 확인 실패: %v\n", err)
		return 1
	}

	after, err := listNames(".")
	if err != nil {
		fmt.Fprintf(os.Stderr, "testguard: 패키지 폴더 검사 실패(끝 목록): %v\n", err)
		return 1
	}
	added := added(before, after)
	if len(added) == 0 {
		return code
	}

	fmt.Fprintf(os.Stderr,
		"testguard: 테스트가 패키지 폴더에 항목을 남겼다 (새로 생긴 항목 %d개): %v\n",
		len(added), added)
	fmt.Fprintln(os.Stderr,
		"testguard: 테스트는 임시 폴더(t.TempDir)만 써야 한다 — 남긴 항목을 이 패키지가 지우지\n"+
			"           않는다. 상대 경로로 넘긴 경로가 원인일 수 있다(조립·핸들러에 넘기는 폴더 인자).")
	return 1
}

// listNames는 dir의 최상위 항목 이름을 정렬해 돌려준다.
// 빈 값은 현재 폴더로 본다(os.ReadDir("")는 빈 문자열을 받지 않는다).
// 숨김 항목도 포함한다 — 테스트가 만든 것은 대체로 숨김이 아니다.
func listNames(dir string) ([]string, error) {
	if dir == "" {
		dir = "."
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("폴더를 읽을 수 없음: %w", err)
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		names = append(names, e.Name())
	}
	sort.Strings(names)
	return names, nil
}

// afterFuncs는 테스트가 끝난 뒤 부를 확인이다. 패키지가 순환 없이 자기 확인을
// 묶을 수 있게 Registration 쪽에서 채운다 (지시 94 (나)).
var afterFuncs []func() error

// RegisterAfter는 m이 끝난 뒤 부를 확인을 등록한다.
//
// 등록 순서대로 부르고, 어느 하나라도 오류를 내면 종료 코드 1이 된다.
// 확인이 자기 패키지 상태만 보면 되고 다른 패키지를 몰라도 되는 확인에 쓴다
// (예: 격리 스키마 잔여). 등록하는 쪽과 부르는 쪽이 서로를 import하지 않게
// 하려는 목적이다 — 이 패키지는 아무것도 모른 채 등록된 함수만 부른다.
func RegisterAfter(fn func() error) {
	afterFuncs = append(afterFuncs, fn)
}

// runAfter는 등록된 확인을 순서대로 부르고 첫 오류를 돌려준다.
func runAfter() error {
	for _, fn := range afterFuncs {
		if err := fn(); err != nil {
			return err
		}
	}
	return nil
}

// added는 after에 있고 before에 없는 항목을 정렬해 돌려준다.
func added(before, after []string) []string {
	have := make(map[string]bool, len(before))
	for _, n := range before {
		have[n] = true
	}
	out := []string{}
	for _, n := range after {
		if !have[n] {
			out = append(out, n)
		}
	}
	sort.Strings(out)
	return out
}
