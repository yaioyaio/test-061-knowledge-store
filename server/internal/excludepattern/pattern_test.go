// 지시 113 D-99 7번 — 사례 표(testdata/exclude-patterns.json)를 읽어
// 맞춤 규칙을 검사한다. 같은 표를 Pythonpytest(ingest/tests)가 함께 읽는다.
package excludepattern

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

type patternCase struct {
	Path    string `json:"path"`
	Pattern string `json:"pattern"`
	Expect  bool   `json:"expect"`
	Note    string `json:"note"`
}

func loadCases(t *testing.T) []patternCase {
	t.Helper()
	path := filepath.Join("..", "..", "..", "testdata", "exclude-patterns.json")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("사례 표 읽기 실패: %v", err)
	}
	var doc struct {
		Cases []patternCase `json:"cases"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("사례 표 파싱 실패: %v", err)
	}
	if len(doc.Cases) < 20 {
		t.Fatalf("사례 %d건 — 표는 20건 이상이어야 한다 (지시 113 D-99 7번)", len(doc.Cases))
	}
	return doc.Cases
}

// TestCaseTable 는 사례 표의 모든 사례를 검사한다.
func TestCaseTable(t *testing.T) {
	cases := loadCases(t)
	for i, c := range cases {
		got := Match(c.Path, []string{c.Pattern})
		if got != c.Expect {
			t.Errorf("사례 %d (%s): 패턴 %q 경로 %q → %v, 기대 %v (%s)",
				i+1, c.Note, c.Pattern, c.Path, got, c.Expect, c.Note)
		}
	}
}

// TestBuiltinPatternsCatchSecrets 는 내장 패턴이 시크릿 파일을 잡는지 본다.
func TestBuiltinPatternsCatchSecrets(t *testing.T) {
	secrets := []string{
		".env",
		".env.local",
		"app.env",
		"server.pem",
		"private.key",
		"identity.p12",
		"identity.pfx",
		"app.jks",
		"app.keystore",
		"id_rsa",
		"id_ed25519",
		"credentials.json",
		"Secrets.md",
	}
	for _, s := range secrets {
		if !Match(s, BuiltinPatterns) {
			t.Errorf("내장 패턴이 잡지 않음: %q", s)
		}
	}
}

// TestBuiltinPatternsSpareNormal 은 일반 파일이 오제외되지 않는지 본다.
func TestBuiltinPatternsSpareNormal(t *testing.T) {
	normal := []string{
		"README.md",
		"environment.md",
		"keynote.md",
		"src/main.ts",
		"docs/guide.txt",
	}
	for _, s := range normal {
		if Match(s, BuiltinPatterns) {
			t.Errorf("일반 파일이 오제외됨: %q", s)
		}
	}
}

// TestMatchBuiltinAndUser 는 내장+사용자 합침 검사를 본다.
func TestMatchBuiltinAndUser(t *testing.T) {
	// 사용자 패턴만 걸리는 경우.
	if !MatchBuiltinAndUser("build/output.js", []string{"build"}) {
		t.Errorf("사용자 패턴 매칭 실패: build/output.js / build")
	}
	// 내장 패턴은 사용자 패턴이 없어도 항상 걸린다.
	if !MatchBuiltinAndUser("certs/server.pem", nil) {
		t.Errorf("내장 패턴 누락: certs/server.pem")
	}
	// 아무것도 안 걸리는 경우.
	if MatchBuiltinAndUser("docs/readme.md", []string{"*.log"}) {
		t.Errorf("오매칭: docs/readme.md / *.log")
	}
}
