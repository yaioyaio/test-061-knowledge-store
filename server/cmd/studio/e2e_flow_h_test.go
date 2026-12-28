// 흐름 H — 마이그레이션만 적용한 빈 DB의 첫 실행 (지시 88 D-74).
//
// 왜 이 테스트가 필요한가: 설치 절차(문서 D4)는 golang-migrate로 db/migrations를
// 적용하는 것뿐이다. 워크스페이스 행을 만드는 곳은 저장소 전체에서
// db/seeds/001_workspace.sql 한 곳뿐이고 그 파일은 문서·코드·도구 어느 데서도
// 참조되지 않는다('개발·테스트 환경 전용' 주석). 즉 문서대로 설치한 새 DB에는
// 워크스페이스 행이 없고, 계정 생성·로그인은 되지만 버킷 생성이 500이 된다.
// 이 테스트는 그 상태를 그대로 재현한다 — 시드를 실행하지 않고 마이그레이션만
// 적용한 격리 스키마에서 서버를 조립하고 첫 실행 경로를 부른다.
//
// 단언 원칙: 이 중 5xx가 나오면 그것이 '빈 DB 첫 실행' 결함이다.
package main

import (
	"net/http"
	"testing"
)

// 흐름 H는 격리 스키마 하네스(newIsoEnv)를 그대로 쓴다. 워크스페이스 행을
// 심지 않는 것은 이미 하네스의 기본 동작이다(지시 88 D-74 — 서버가 시작 때 보장).
// 계정 생성·로그인은 흐름 G·H·I가 같이 쓰는 공용 도우미(isoSetupAndLogin)를 쓴다
// (지시 89 (나) — 복사해 붙이지 않는다).

// TestE2EFlowHFirstRun은 빈 DB 첫 실행 경로를 밟는다.
func TestE2EFlowHFirstRun(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름H")

	t.Run("01 워크스페이스 조회는 기본 워크스페이스를 돌려준다", func(t *testing.T) {
		res := env.client.get("/api/v1/workspace/")
		res.wantStatus(t, http.StatusOK, "워크스페이스 조회")
		body := res.JSON(t)
		if got := str(t, body, "name"); got != "기본 워크스페이스" {
			t.Errorf("워크스페이스 이름 = %q, 기대 '기본 워크스페이스'", got)
		}
	})

	t.Run("02 버킷을 만들고 목록에 있다", func(t *testing.T) {
		res := env.client.post("/api/v1/buckets/", map[string]any{
			"name":       "흐름H 첫 버킷",
			"ingestMode": "manual",
			"sortOrder":  995,
		})
		res.wantStatus(t, http.StatusCreated, "버킷 생성")
		bucketID := str(t, res.JSON(t), "id")

		list := env.client.get("/api/v1/buckets/")
		list.wantStatus(t, http.StatusOK, "버킷 목록")
		if !containsBucket(list.Arr(t, "items"), bucketID) {
			t.Fatalf("버킷 목록에 만든 버킷이 없음: %s", truncate(string(list.Body), 300))
		}
	})

	t.Run("03 설정·알림·검수 큐는 빈 상태로 200이다", func(t *testing.T) {
		settings := env.client.get("/api/v1/settings/")
		settings.wantStatus(t, http.StatusOK, "설정 조회")

		ntfs := env.client.get("/api/v1/notifications/")
		ntfs.wantStatus(t, http.StatusOK, "알림 목록")

		queue := env.client.get("/api/v1/review/queue")
		queue.wantStatus(t, http.StatusOK, "검수 큐")
	})

	// 호출 기록을 전역 모음에 합쳐 계약 검사를 태운다.
	e2eGlobalCalls.mu.Lock()
	e2eGlobalCalls.calls = append(e2eGlobalCalls.calls, env.calls.calls...)
	e2eGlobalCalls.mu.Unlock()
	e2eCheckContract(t)
}
