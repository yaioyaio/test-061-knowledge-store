// 지시 36 A5 — 물리적 병합에서 링크 기록 파일 이어붙이기 단위 테스트.
// mergeLinkRecords는 파일 조작만 하므로 실행기 파이프라인 전체 없이 직접 검증한다.
// 임시 폴더만 사용 — 실제 작업 폴더를 건드리지 않는다.

package migrationhandler

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/backupstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// TestMergeLinkRecordsAppends는 원본 버킷들의 링크 기록이 대상 버킷 기록 파일로
// 합쳐지는지 검증한다 (지시 36 A5). 원본 파일은 그대로 둔다.
func TestMergeLinkRecordsAppends(t *testing.T) {
	linksDir := t.TempDir()

	// 원본 버킷 두 개의 링크 기록을 준비한다.
	srcA := "bkt-AAAAAAAAAAAAAAAAAAAAAAAAAA"
	srcB := "bkt-BBBBBBBBBBBBBBBBBBBBBBBBBB"
	lineA := "- 링크: ws1:bkt-a:n1 → ws1:bkt-a:n2 (REFERENCES) [2026-12-28T00:00:00Z] — A 링크\n"
	lineB := "- 링크: ws1:bkt-b:n1 → ws1:bkt-b:n2 (DECIDES) [2026-12-28T01:00:00Z] — B 링크\n"
	if err := os.WriteFile(filepath.Join(linksDir, srcA+".md"), []byte(lineA), 0o644); err != nil {
		t.Fatalf("원본 A 링크 쓰기 실패: %v", err)
	}
	if err := os.WriteFile(filepath.Join(linksDir, srcB+".md"), []byte(lineB), 0o644); err != nil {
		t.Fatalf("원본 B 링크 쓰기 실패: %v", err)
	}

	// 대상 버킷에는 기존 링크가 없다.
	target := "bkt-CCCCCCCCCCCCCCCCCCCCCCCCCC"
	ex := &Executor{
		log:   logging.New(),
		scope: backupstore.Scope{LinksDir: linksDir},
	}

	if err := ex.mergeLinkRecords([]string{srcA, srcB}, target); err != nil {
		t.Fatalf("링크 병합 실패: %v", err)
	}

	// 대상 파일에 두 줄이 모두 들어 있어야 한다.
	data, err := os.ReadFile(filepath.Join(linksDir, target+".md"))
	if err != nil {
		t.Fatalf("대상 링크 파일 읽기 실패: %v", err)
	}
	content := string(data)
	if !strings.Contains(content, "A 링크") || !strings.Contains(content, "B 링크") {
		t.Errorf("대상 링크 파일에 원본 링크 모두 없음: %q", content)
	}
	// 원본 파일은 그대로 유지된다.
	origA, _ := os.ReadFile(filepath.Join(linksDir, srcA+".md"))
	if string(origA) != lineA {
		t.Errorf("원본 A 파일 변경됨: %q", origA)
	}
	origB, _ := os.ReadFile(filepath.Join(linksDir, srcB+".md"))
	if string(origB) != lineB {
		t.Errorf("원본 B 파일 변경됨: %q", origB)
	}
}

// TestMergeLinkRecordsKeepsExistingTarget는 대상 버킷에 이미 링크 기록이 있으면
// 그 내용을 먼저 두고 원본 링크를 뒤에 덧붙이는지 검증한다 (덮어쓰기 금지).
func TestMergeLinkRecordsKeepsExistingTarget(t *testing.T) {
	linksDir := t.TempDir()

	srcA := "bkt-AAAAAAAAAAAAAAAAAAAAAAAAAA"
	lineA := "- 링크: ws1:bkt-a:n1 → ws1:bkt-a:n2 (REFERENCES) — 새 링크\n"
	if err := os.WriteFile(filepath.Join(linksDir, srcA+".md"), []byte(lineA), 0o644); err != nil {
		t.Fatalf("원본 링크 쓰기 실패: %v", err)
	}

	target := "bkt-CCCCCCCCCCCCCCCCCCCCCCCCCC"
	existing := "- 링크: ws1:bkt-c:n1 → ws1:bkt-c:n2 (ABOUT) — 기존 대상 링크\n"
	if err := os.WriteFile(filepath.Join(linksDir, target+".md"), []byte(existing), 0o644); err != nil {
		t.Fatalf("기존 대상 링크 쓰기 실패: %v", err)
	}

	ex := &Executor{
		log:   logging.New(),
		scope: backupstore.Scope{LinksDir: linksDir},
	}
	if err := ex.mergeLinkRecords([]string{srcA}, target); err != nil {
		t.Fatalf("링크 병합 실패: %v", err)
	}

	data, err := os.ReadFile(filepath.Join(linksDir, target+".md"))
	if err != nil {
		t.Fatalf("대상 링크 파일 읽기 실패: %v", err)
	}
	content := string(data)
	if !strings.Contains(content, "기존 대상 링크") {
		t.Errorf("기존 대상 링크가 사라짐 — 덮어쓰기 위반: %q", content)
	}
	if !strings.Contains(content, "새 링크") {
		t.Errorf("원본 링크가 병합되지 않음: %q", content)
	}
}

// TestMergeLinkRecordsNoLinks는 링크 기록이 하나도 없으면 아무것도 쓰지 않는지 확인한다.
func TestMergeLinkRecordsNoLinks(t *testing.T) {
	linksDir := t.TempDir()
	target := "bkt-CCCCCCCCCCCCCCCCCCCCCCCCCC"
	ex := &Executor{
		log:   logging.New(),
		scope: backupstore.Scope{LinksDir: linksDir},
	}
	if err := ex.mergeLinkRecords([]string{"bkt-AAAAAAAAAAAAAAAAAAAAAAAAAA"}, target); err != nil {
		t.Fatalf("링크 병합 실패: %v", err)
	}
	// 대상 파일이 생기지 않아야 한다 (합칠 것이 없음).
	if _, err := os.Stat(filepath.Join(linksDir, target+".md")); err == nil {
		t.Error("합칠 링크가 없는데 대상 파일이 생김")
	}
}
