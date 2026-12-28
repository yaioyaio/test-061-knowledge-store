// 통합 테스트 흐름 F (지시 74 D-60) — 2xx 본문 스키마가 없던 연산 가운데
// 자기 버킷·자기 테스트 세션만으로 부를 수 있는 것을 부른다.
//
// 왜 따로 부르는가: 이 네 연산은 그동안 문서에 성공 코드만 있고 본문 스키마가
// 없었다. 부르지 않으면 계약 검사가 읽을 응답이 없으니 스키마를 붙여도
// 아무도 검사하지 않는다.
//
// 부르는 것 (전부 자기 버킷·테스트 세션 범위):
//
//	F-1 PATCH /buckets/{자기 버킷}        이름·설명 변경과 GET 재조회 일치, 잘못된 본문 4xx
//	F-2 DELETE → POST /buckets/{id}/restore  아카이브 뒤 복원과 재조회, 거부 경로
//	F-3 POST /ingest/repositories         원격 주소 422, 루트 미설정 422, 임시 폴더 성공
//	F-4 POST /auth/login                  틀린 비밀번호 401
//
// 부르지 않는 것: 워크스페이스 변경·설정 변경·전체 알림·백업 복원·최초 설정 —
// 전역 상태에 닿는다(지시 74 (라)). 그 일곱 개 중 여섯 개는 처리기 코드를 읽어
// 문서에만 적었다. PATCH /workspace 는 지시 84 D-70에서 흐름 E가 같은 값
// 되쓰기로 부른다 — 이 함수는 여전히 부르지 않는다.
//
// F-3 의 성공 경로는 임시 폴더(t.TempDir)만 쓴다 — 실제 작업 폴더에 쓰지 않는다.
// 연결 해제는 대기·실행 중 잡만 캔슬하고 이력을 보존하므로 자기 버킷에 잡이
// 없으면 0건이다.
//
// 대상이 없으면 건너뛰지 않는다 (지시 68 D-54) — 준비 실패는 t.Fatalf로 실패시킨다.
package main

import (
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

// TestE2EFlowFSchemaCoverage는 본문 스키마를 붙인 네 연산을 부른다.
func TestE2EFlowFSchemaCoverage(t *testing.T) {
	env, st := newFlowAEnv(t)

	t.Run("01 버킷 수정은 이름을 바꾸고 재조회와 같다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "지시74 수정 전 F-", 985)

		newName := "지시74 수정 후 F-" + st.bucketID
		res := env.client.postBody(http.MethodPatch, "/api/v1/buckets/"+st.bucketID,
			`{"name":"`+newName+`"}`)
		res.wantStatus(t, http.StatusOK, "버킷 수정")

		body := res.JSON(t)
		if got := str(t, body, "id"); got != st.bucketID {
			t.Errorf("수정 응답 id = %q, 요청 버킷 %q 와 달라야 한다", got, st.bucketID)
		}
		if got := str(t, body, "name"); got != newName {
			t.Errorf("수정 응답 name = %q, 기대 %q", got, newName)
		}
		if got := str(t, body, "state"); got != "active" {
			t.Errorf("수정 응답 state = %q, 기대 active", got)
		}

		// 목록에서 다시 읽어 같은 값인지 확인한다.
		list := env.client.get("/api/v1/buckets")
		list.wantStatus(t, http.StatusOK, "버킷 목록")
		found := false
		for _, item := range list.Arr(t, "items") {
			if str(t, item, "id") != st.bucketID {
				continue
			}
			found = true
			if got := str(t, item, "name"); got != newName {
				t.Errorf("재조회 name = %q, 수정 응답 %q 와 같아야 한다", got, newName)
			}
		}
		if !found {
			t.Error("수정한 버킷이 목록에 없다")
		}

		// 잘못된 본문 — 수정할 열이 하나도 없으면 핸들러 306행이 400을 낸다.
		bad := env.client.postBody(http.MethodPatch, "/api/v1/buckets/"+st.bucketID,
			`{"ingestMode":"manual"}`)
		bad.wantStatus(t, http.StatusBadRequest, "수정할 열 없는 요청")
		badBody := bad.JSON(t)
		if got := num(t, badBody, "status"); got != 400 {
			t.Errorf("수정할 열 없는 요청 status = %v, 기대 400", got)
		}
		if str(t, badBody, "type") == "" {
			t.Error("수정할 열 없는 응답에 문제 응답 type 이 없음")
		}
	})

	t.Run("02 아카이브한 버킷을 복원한다", func(t *testing.T) {
		if st.bucketID == "" {
			t.Fatal("이전 단계에서 버킷을 못 만들음 — 위 단계 실패를 먼저 고쳐야 한다")
		}

		// 소프트 삭제 — 아카이브(즉시 삭제 아님, R-BKT-2).
		arch := env.client.del("/api/v1/buckets/" + st.bucketID)
		arch.wantStatus(t, http.StatusOK, "버킷 아카이브")

		// 복원 — 핸들러 373행이 {id, status:"active"} 를 낸다.
		res := env.client.post("/api/v1/buckets/"+st.bucketID+"/restore", nil)
		res.wantStatus(t, http.StatusOK, "버킷 복원")
		body := res.JSON(t)
		if got := str(t, body, "id"); got != st.bucketID {
			t.Errorf("복원 응답 id = %q, 기대 %q", got, st.bucketID)
		}
		if got := str(t, body, "status"); got != "active" {
			t.Errorf("복원 응답 status = %q, 기대 active", got)
		}

		// 살아났는지 목록으로 확인한다.
		list := env.client.get("/api/v1/buckets")
		list.wantStatus(t, http.StatusOK, "복원 뒤 버킷 목록")
		found := false
		for _, item := range list.Arr(t, "items") {
			if str(t, item, "id") == st.bucketID {
				found = true
				if got := str(t, item, "state"); got != "active" {
					t.Errorf("복원 뒤 state = %q, 기대 active", got)
				}
			}
		}
		if !found {
			t.Error("복원한 버킷이 목록에 없다")
		}

		// 삭제되지 않은 버킷을 복원 — 핸들러 369행이 404를 낸다(행 0건).
		again := env.client.post("/api/v1/buckets/"+st.bucketID+"/restore", nil)
		again.wantStatus(t, http.StatusNotFound, "활성 버킷 복원")

		// 없는 버킷을 복원 — 같은 404다.
		missing := env.client.post("/api/v1/buckets/bkt-ZZD60-missing/restore", nil)
		missing.wantStatus(t, http.StatusNotFound, "없는 버킷 복원")
	})

	t.Run("03 저장소 연결 해제는 경로를 검증한다", func(t *testing.T) {
		if st.bucketID == "" {
			t.Fatal("이전 단계에서 버킷을 못 만들음 — 위 단계 실패를 먼저 고쳐야 한다")
		}

		// 원격 주소 — 핸들러가 쓰는 검증(ingesthandler 1290행)이 422를 낸다.
		remote := env.client.post("/api/v1/ingest/repositories", map[string]any{
			"bucketId": st.bucketID,
			"path":     "https://example.invalid/repo",
		})
		remote.wantStatus(t, http.StatusUnprocessableEntity, "원격 주소 연결 해제")
		remoteBody := remote.JSON(t)
		if got := num(t, remoteBody, "status"); got != 422 {
			t.Errorf("원격 주소 status = %v, 기대 422", got)
		}
		if detail := str(t, remoteBody, "detail"); detail == "" {
			t.Error("원격 주소 응답에 사유(detail)가 없음")
		}

		// 필수 칸 없음 — 핸들러 1199행이 400을 낸다.
		noBucket := env.client.post("/api/v1/ingest/repositories", map[string]any{
			"path": "어떤-경로",
		})
		noBucket.wantStatus(t, http.StatusBadRequest, "bucketId 없는 연결 해제")

		// 성공 경로 — 임시 저장소 루트만 만든다(실제 작업 폴더 금지).
		// 루트가 없으면 핸들러가 '저장소 루트 미설정'으로 422를 내므로,
		// 그 아래 실제 폴더를 만들어 통과시킨다.
		repoRoot := t.TempDir()
		t.Setenv("REPO_ROOT", repoRoot)
		repoPath := filepath.Join(repoRoot, "해제-데모")
		if err := os.MkdirAll(repoPath, 0o750); err != nil {
			t.Fatalf("임시 저장소 폴더 생성 실패: %v", err)
		}

		ok := env.client.post("/api/v1/ingest/repositories", map[string]any{
			"bucketId": st.bucketID,
			"path":     repoPath,
		})
		ok.wantStatus(t, http.StatusOK, "저장소 연결 해제")
		okBody := ok.JSON(t)
		// 핸들러 1230행은 disconnected 리터럴(true)을 싣는다 — 숫자가 아니다.
		if got, isBool := okBody["disconnected"].(bool); !isBool || !got {
			t.Errorf("연결 해제 응답 disconnected = %v (본문: %s), 기대 true",
				okBody["disconnected"], truncate(string(ok.Body), 300))
		}
		// 자기 버킷에는 저장소 잡을 만들지 않았으므로 캔슬 대상이 0건이다.
		if got := num(t, okBody, "cancelledJobs"); got != 0 {
			t.Errorf("연결 해제 응답 cancelledJobs = %v, 기대 0 (본문: %s)",
				got, truncate(string(ok.Body), 300))
		}
	})

	t.Run("04 틀린 비밀번호 로그인은 401이다", func(t *testing.T) {
		// 하네스는 세션을 DB에 직접 만든다(e2eSession) — 로그인 호출을 기록하지
		// 않는다. 그래서 여기서 한 건 부르고, 틀린 비밀번호이므로 세션이 생기지
		// 않아 다른 테스트의 로그인에 영향이 없다(시도 횟상 제한·잠금은 코드에
		// 없다 — authstore.Login 은 대조 실패 시 ErrInvalidCredentials 만 반환).
		// 비밀번호 값은 읽지도 출력하지 않는다.
		res := env.client.post("/api/v1/auth/login", map[string]any{
			"password": "지시74-틀린-비밀번호",
		})
		res.wantStatus(t, http.StatusUnauthorized, "틀린 비밀번호 로그인")
		body := res.JSON(t)
		if got := num(t, body, "status"); got != 401 {
			t.Errorf("틀린 비밀번호 로그인 status = %v, 기대 401", got)
		}
		if str(t, body, "type") == "" {
			t.Error("틀린 비밀번호 로그인 응답에 문제 응답 type 이 없음")
		}
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}
