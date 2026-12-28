// 이 패키지의 테스트가 서버 패키지 폴더에 파일·폴더를 남기지 않는지 검사한다 (지시 78 D-64, 지시 81 D-67에서 전체 패키지로 확대).
//
// go test는 각 패키지의 소스 폴더에서 실행되므로 테스트가 상대 경로나 기본 경로를
// 그대로 넘기면 이 폴더에 항목이 생긴다. 남기면 실패하고, 남긴 항목은 지우지 않는다 —
// 원인 테스트가 t.TempDir() 를 쓰도록 고치는 것이 답이고, 지우면 원인이 숨겨진다.
// 예외 목록도 두지 않는다.
package workspacehandler

import (
	"os"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/testguard"
)

func TestMain(m *testing.M) {
	os.Exit(testguard.Run(m.Run))
}
