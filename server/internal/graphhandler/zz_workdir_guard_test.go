// 이 패키지의 테스트가 서버 패키지 폴더에 파일·폴더를 남기지 않는지 검사한다 (지시 78 D-64).
//
// 이 패키지에는 실제로 한 번 잔여물이 생겼다 — 링크 기록 폴더의 기본값을 임시 폴더로
// 격리하지 않는 테스트가 실행되면 기본 경로(ws-local/links)가 현재 폴더 기준으로
// 만들어진다. 그 잔여물이 다음 실행의 상태까지 바꿔 중복 링크 409를 냈다(지시 77).
// 그래서 남기면 실패한다.
//
// 가드는 남긴 항목을 지우지 않는다. 원인 테스트가 임시 폴더를 쓰도록 고치는 것이 답이다.
package graphhandler

import (
	"os"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/testguard"
)

func TestMain(m *testing.M) {
	os.Exit(testguard.Run(m.Run))
}
