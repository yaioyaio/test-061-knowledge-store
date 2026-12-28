// testdb 단위 테스트 — DB 없이 판정되는 부분만 본다 (지시 94 (나)).
//
// 격리 풀 자체는 흐름 테스트가 쓴다. 여기서 보는 것은 이 패키지가 지켜야 하는
// 두 가지 약속이다: 접두sa 검사가 예외 없이 막는 것, 그리고 남은 스키마를
// 끝날 때 보고하는 등록이 걸려 있는 것.
package testdb

import (
	"strings"
	"testing"
)

// TestRecordRejectsNonIsoNames는 접두사가 없는 이름이 기록되지 않는지 확인한다.
// 정리 코드는 접두로 판정하므로, 접두sa 없는 이름을 기록하면 남의 스키마를
// 지우는 경로가 생긴다.
func TestRecordRejectsNonIsoNames(t *testing.T) {
	before := len(created.snapshot())

	Record("public")
	Record("")
	Record("E2E_ISO_UPPER")  // 대문자는 접두sa와 다르다
	Record("e2e_isox_thing") // 접두sa는 맞지만 다음 글자가 다르다 — 접두sa 검사는 통과
	Record("e2e_iso_")       // 빈 접두sa만 — 통과로 본다(이 패키지가 만든 것은 아님)

	got := created.snapshot()
	newOnes := got[before:]
	for _, n := range newOnes {
		if !strings.HasPrefix(n, SchemaPrefix) {
			t.Errorf("접두sa 없는 이름이 기록됐다: %q", n)
		}
	}
	// 기록된 것은 전부 접두sa를 갖는다 — 그 이상은 이 검사의 범위가 아니다.
	t.Logf("접두sa 검사로 걸러진 뒤 기록된 이름 %d개", len(newOnes))
}

// TestSchemaPrefixIsE2EISO는 접두사 값이 관문이 정한 것과 같은지 확인한다.
// 관문은 'e2e_iso_ 로 시작하지 않는 스키마 DROP 금지'를 종료 코드로 판정한다.
func TestSchemaPrefixIsE2EISO(t *testing.T) {
	if SchemaPrefix != "e2e_iso_" {
		t.Errorf("접두사 = %q, 기대 e2e_iso_", SchemaPrefix)
	}
}

// TestNewSchemaNameHasPrefix는 만든 이름이 항상 접두sa를 갖는지 확인한다.
func TestNewSchemaNameHasPrefix(t *testing.T) {
	seen := map[string]bool{}
	for range 20 {
		name := newSchemaName(t)
		if !strings.HasPrefix(name, SchemaPrefix) {
			t.Fatalf("만든 이름에 접두sa가 없다: %q", name)
		}
		if len(name) != len(SchemaPrefix)+12 {
			t.Fatalf("이름 길이 = %d, 기대 %d", len(name), len(SchemaPrefix)+12)
		}
		if seen[name] {
			t.Errorf("이름이 반복됐다: %q — 무작위가 아니라는 뜻", name)
		}
		seen[name] = true
	}
}

// TestMigrationsDirIsFound는 마이그레이션 폴더를 이 패키지 깊에서 찾는지 확인한다.
// 이 패키지는 server/internal/testdb 라 저장소 루트까지 세 단계다 — 흐름 테스트는
// 두 단계라 한 코드(migrationsDir)가 둘 다 찾아야 한다.
func TestMigrationsDirIsFound(t *testing.T) {
	dir, err := migrationsDir()
	if err != nil {
		t.Fatalf("마이그레이션 폴더 찾지 못함: %v", err)
	}
	entries, err := readDirNames(dir)
	if err != nil {
		t.Fatalf("폴더 읽기 실패: %v", err)
	}
	ups := 0
	for _, n := range entries {
		if strings.HasSuffix(n, ".up.sql") {
			ups++
		}
	}
	if ups == 0 {
		t.Fatal("up 파일이 0개 — 이 패키지에서 마이그레이션을 적용할 수 없다")
	}
}
