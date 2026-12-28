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
package main

import (
	"os"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/testguard"
)

func TestMain(m *testing.M) {
	os.Exit(testguard.Run(m.Run))
}
