// 지시 78 (나) — 패키지 폴더 검사기의 단위 테스트.
// 임시 폴더에서 검사한다 — 이 테스트가 자기 패키지를 더럽히지 않으려고다.
package testguard

import (
	"os"
	"path/filepath"
	"sort"
	"testing"
)

// TestAddedFindsNewEntries는 새로 생긴 항목을 잡는지 본다.
func TestAddedFindsNewEntries(t *testing.T) {
	before := []string{"a.go", "b.go", "sub"}
	after := []string{"a.go", "b.go", "sub", "ws-local", "notes.md"}

	got := added(before, after)
	want := []string{"notes.md", "ws-local"}
	if len(got) != len(want) {
		t.Fatalf("찾은 항목 = %v, 기대 %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("%d번째 항목 = %q, 기대 %q", i, got[i], want[i])
		}
	}
}

// TestAddedIgnoresRemoved는 사라진 항목을 '새로 생긴 것'으로 세지 않는지 본다.
// 지운 항목까지 보고하면 잔여물 정리도 실패로 잡혀 이상하다.
func TestAddedIgnoresRemoved(t *testing.T) {
	got := added([]string{"a", "b", "c"}, []string{"a", "c"})
	if len(got) != 0 {
		t.Errorf("새로 생긴 항목 = %v, 기대 없음 (사라진 것은 새로 생긴 것이 아님)", got)
	}
}

// TestGuardCatchesNewFolder는 임시 폴더에 검사 후 폴더를 만들어 생기는지 본다.
func TestGuardCatchesNewFolder(t *testing.T) {
	dir := t.TempDir()

	g, err := New(dir)
	if err != nil {
		t.Fatalf("검사기 생성 실패: %v", err)
	}

	// 검사 시점 이후에 만든다 — 폴더와 파일을 각각 하나씩.
	if err := os.Mkdir(filepath.Join(dir, "ws-local"), 0o750); err != nil {
		t.Fatalf("폴더 생성 실패: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "left.md"), []byte("x"), 0o600); err != nil {
		t.Fatalf("파일 생성 실패: %v", err)
	}

	added, err := g.Check()
	if err != nil {
		t.Fatalf("검사 실패: %v", err)
	}

	got := append([]string{}, added...)
	sort.Strings(got)
	want := []string{"left.md", "ws-local"}
	if len(got) != len(want) {
		t.Fatalf("새로 생긴 항목 = %v, 기대 %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("%d번째 = %q, 기대 %q", i, got[i], want[i])
		}
	}

	// 가드는 남긴 항목을 지우지 않아야 한다 — 원인 테스트를 숨기면 안 된다.
	if _, err := os.Stat(filepath.Join(dir, "ws-local")); err != nil {
		t.Errorf("검사가 남긴 항목을 지웠다: %v", err)
	}
}

// TestGuardPassesWhenNothingChanges는 아무것도 안 바뀌면 통과하는지 본다.
func TestGuardPassesWhenNothingChanges(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "already"), 0o750); err != nil {
		t.Fatalf("폴더 생성 실패: %v", err)
	}
	// 목록을 읽기 전에 만든다 — 검사 기준 시점의 일부여야 통과한다.
	if err := os.WriteFile(filepath.Join(dir, "made-before-list.txt"), []byte("x"), 0o600); err != nil {
		t.Fatalf("파일 생성 실패: %v", err)
	}

	g, err := New(dir)
	if err != nil {
		t.Fatalf("검사기 생성 실패: %v", err)
	}

	added, err := g.Check()
	if err != nil {
		t.Fatalf("검사 실패: %v", err)
	}
	if len(added) != 0 {
		t.Errorf("새로 생긴 항목 = %v, 기대 없음", added)
	}
}

// TestGuardReportsUnreadableDir는 읽을 수 없는 폴더를 통과로 보지 않는지 본다.
func TestGuardReportsUnreadableDir(t *testing.T) {
	_, err := New(filepath.Join(t.TempDir(), "no-such-dir"))
	if err == nil {
		t.Fatal("없는 폴더에서도 검사기가 만들어짐 — 검사를 못 하는 상태로 통과하면 안 된다")
	}
}

// TestRunReturnsInnerCodeWhenClean는 변화가 없으면 안의 종료 코드를 그대로 돌려주는지 본다.
// 실제 폴더 변화를 주입할 수 없으므로 이 함수 자체는 현재 폴더를 검사한다 —
// 이 패키지의 테스트는 자기 패키지에 아무것도 남기지 않으므로 통과해야 한다.
func TestRunReturnsInnerCodeWhenClean(t *testing.T) {
	called := false
	code := Run(func() int {
		called = true
		return 42
	})
	if !called {
		t.Fatal("안의 함수가 호출되지 않음")
	}
	if code != 42 {
		t.Errorf("반환 종료 코드 = %d, 기대 42 (변화가 없으면 안의 코드를 그대로 쓴다)", code)
	}
}

// TestRunOverridesCodeWhenDirty는 변화가 있으면 통과해도 1을 돌려주는지 본다.
// 이 패키지의 폴더에 잠깐 파일을 만들고(안의 함수가 만든다) 검사 뒤에 지운다 —
// 이 테스트가 남기는 변화는 이 한 개로 국한된다. 목록 읽기가 실행 전에 이뤄지므로
// 이 파일은 잡혀야 한다(읽기·실행 순서를 뒤집으면 안 잡힌다 — 그 결함을 막는 단언이다).
func TestRunOverridesCodeWhenDirty(t *testing.T) {
	probe := "testguard-selfcheck.tmp"
	t.Cleanup(func() { _ = os.Remove(probe) })

	code := Run(func() int {
		if err := os.WriteFile(probe, []byte("x"), 0o600); err != nil {
			t.Fatalf("안의 함수에서 파일 생성 실패: %v", err)
		}
		return 0
	})

	if code != 1 {
		t.Errorf("반환 종료 코드 = %d, 기대 1 (패키지 폴더에 항목이 생겼으므로 — 통과해도 실패)", code)
	}
}
