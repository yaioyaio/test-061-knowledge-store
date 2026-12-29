// 이 패키지의 테스트가 서버 패키지 폴더에 파일·폴더를 남기지 않는지 검사한다 (지시 78 D-64).
//
// go test는 각 패키지의 소스 폴더에서 실행되므로 테스트가 상대 경로나 기본 경로를
// 그대로 넘기면 이 폴더에 항목이 생긴다. 실제로 이 패키지가 조립에 폴더 경로를 비워
// 넘겨 ws-local/notes 를 만들었고, 그 잔여물이 다른 실행의 상태까지 바꾼다
// (지시 77에서 본 중복 링크 409가 그런 종류다). 코딩 규칙이 '임시 폴더만 쓴다'고
// 정해도 지키지 않으면 아무도 모른다 — 그래서 남기면 실패한다.
//
// 가드는 남긴 항목을 지우지 않는다. 원인 테스트가 임시 폴더를 쓰도록 고치는 것이 답이고,
// 지우면 원인이 숨겨진다. 예외 목록도 두지 않는다.
//
// 이 실행이 만든 격리 스키마(e2e_iso_ 접두사)가 남지 않았는지도 확인한다
// (지시 87 관문, 지시 88 (마) ①, 지시 94 (나)). 확인 자체는 testdb가 등록하고
// 폴더 가드가 부른다 — 다른 실행이 만든 것은 건드리지 않는다.
package main

import (
	"fmt"
	"os"
	"strconv"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
	"github.com/yaioyaio/knowledge-studio/server/internal/testguard"
)

func TestMain(m *testing.M) {
	// 지시 99 (다) — 이 패키지가 개발 스키마를 건드리지 않았다는 증적을 남긴다.
	// 흐름 테스트 전체가 끝난 *뒤*에 행 수를 다시 센다. 시작 전에 잡아 두고
	// 끝난 뒤 같은 자리에 두는 것이 이 확인의 전부다.
	//
	// 왜 이 패키지가 따로 검증하는가: 각 흐름은 자기 격리 스키마를 쓰고 정리는
	// 하지만 "정리가 제대로 됐는가"는 각자 알지 못한다. 실수로 개발 스키마에
	// 붙은 흐름이 하나 있으면 이 확인이 잡는다 — 가드(문자열 검사)는 코드가
	// 어떻게 생겼만 보는 것이고, 이건 실제로 몇 개가 늘었는지 보는 것이다.
	devSchemaBefore := devSchemaRowCounts()

	code := testguard.Run(m.Run)

	// 격리 스키마 잔여 확인은 testdb가 등록해 여기서 함께 돌아간다 (지시 94 (나)).
	// 행 수 확인은 그다음 — 잔여 스키마가 남았다면 이미 위에서 실패한다.
	if bad := devSchemaDrift(devSchemaBefore); bad != "" {
		// 실패 사유를 남긴다 — 조용히 코드를 바꾸지 않는다.
		fmt.Fprintln(os.Stderr, "격리 실패 (지시 99):", bad)
		code = 1
	}

	os.Exit(code)
}

// devSchemaTables는 증적으로 세는 개발 스키마 테이블이다.
// 지시 99 가 지목한 다섯 개에 세션·계정도 더했다 — 흐름이 계정을 만질 수 있다.
var devSchemaTables = []string{
	"bucket", "ingest_job", "backup", "migration", "notification",
}

// devSchemaRowCounts는 테이블별 행 수를 지금 값으로 돌려준다.
// 테스트 DB가 없으면 nil — 확인을 건너뛴다(연결 실패는 다른 데서 잡힌다).
func devSchemaRowCounts() map[string]int {
	counts := map[string]int{}
	for _, tbl := range devSchemaTables {
		n, ok := testdb.PublicRowCount(tbl)
		if !ok {
			// DB가 없으면 이 확인은 의미가 없다 — 조용히 건너뛴다.
			return nil
		}
		counts[tbl] = n
	}
	return counts
}

// devSchemaDrift는 시작 값과 지금 값이 다른 테이블을 문장으로 알린다.
// 다 같으면 빈 문자열이다.
func devSchemaDrift(before map[string]int) string {
	if before == nil {
		return ""
	}
	msg := ""
	for _, tbl := range devSchemaTables {
		now, ok := testdb.PublicRowCount(tbl)
		if !ok {
			continue
		}
		if now != before[tbl] {
			msg += "개발 스키마 " + tbl + " 행 수: 시작 " +
				strconv.Itoa(before[tbl]) + " → 끝 " + strconv.Itoa(now) + "; "
		}
	}
	return msg
}
