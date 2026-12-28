// 통합 테스트 흐름 E (지시 72 D-58) — 통합 모드·마이그레이션의 확인 토큰 1차 단계를 부른다.
//
// 이 경로는 전역 상태(통합 모드 행)와 마이그레이션 표에 닿는다. 토큰을 실제로
// 소진해 실행까지 가는 2차 요청은 부르지 않는다 — 통합 모드를 실제로 바꾸고 다른
// 테스트의 버킷에 닿는다. 1차(토큰 없음)는 아무것도 실행하지 않으니 그 단계만
// 안전하다. 핸들러 주석도 "1차: 아무것도 실행하지 않는다 (migration 행 0)"이라고
// 못박는다(workspacehandler 174행, migrationhandler 133행).
//
// 대상이 없으면 건너뛰지 않는다 (지시 68 D-54) — 준비 실패는 t.Fatalf로 실패시킨다.
package main

import (
	"encoding/json"
	"net/http"
	"testing"
)

// 확인 토큰 1차 응답에서 공통으로 확인하는 세 칸 — 지시 72 D-58 (나).
// 핸들러 실측: workspacehandler 179행, migrationhandler 138행·514행이
// confirmToken·expiresIn(300)·preview를 확장 멤버로 싣는다.
func e2eWantConfirmToken(t *testing.T, res e2eResp, when string) map[string]any {
	t.Helper()

	res.wantStatus(t, http.StatusUnprocessableEntity, when)
	if len(res.Body) == 0 || !json.Valid(res.Body) {
		t.Fatalf("%s: 본문이 JSON 이 아님 — %s", when, truncate(string(res.Body), 300))
	}
	body := res.JSON(t)

	tok := str(t, body, "confirmToken")
	if tok == "" {
		t.Errorf("%s: confirmToken 이 비어 있음 (본문: %s)",
			when, truncate(string(res.Body), 300))
	}
	if got := num(t, body, "expiresIn"); got != 300 {
		t.Errorf("%s: expiresIn = %v, 기대 300 (본문: %s)",
			when, got, truncate(string(res.Body), 300))
	}
	if _, ok := body["preview"]; !ok {
		t.Errorf("%s: preview 없음 (본문: %s)",
			when, truncate(string(res.Body), 300))
	}
	// 문제 응답 표준 칸도 함께 본다 — 이 스키마가 문제 응답이라는 확인이다.
	if got := num(t, body, "status"); got != 422 {
		t.Errorf("%s: status = %v, 기대 422", when, got)
	}
	if str(t, body, "type") == "" {
		t.Errorf("%s: 문제 응답 type 없음", when)
	}
	return body
}

// TestE2EFlowEMigrationConfirm은 통합 모드·마이그레이션의 확인 토큰 1차 단계를 부른다.
//
// 부르는 연산 (전부 1차 — 아무것도 실행하지 않는 요청):
//
//	PUT  /workspace/integration-mode   물리 통합, 토큰 없음 → 422
//	POST /migration/physical           토큰 없음 → 422, 틀린 토큰 → 422
//	POST /migration/restore-logical    없는 ID → 404
//	GET  /migration/{migrationId}      없는 ID → 404
//
// 부르지 않는 것: 토큰을 소진해 실행하는 2차 요청(통합 모드를 실제로 바꾼다),
// 완료된 잡을 만드는 물리 통합 실행(버킷 데이터를 옮긴다).
//
// 통합 모드는 전역 값이라 '요청 전후 같음'을 확인한다 — 통합 모드를 바꾸는 다른
// 통합 테스트가 없음을 확인한 뒤 넣었다(지시 72 (라)). 이 테스트 자체는 1차만
// 부르므로 값을 바꾸지 않는다.
func TestE2EFlowEMigrationConfirm(t *testing.T) {
	env, st := newFlowAEnv(t)

	// 요청 전 통합 모드 — 뒤에서 그대로인지 비교한다.
	var modeBefore string

	t.Run("00 통합 모드 현재 값을 읽어 둔다", func(t *testing.T) {
		res := env.client.get("/api/v1/workspace/integration-mode")
		res.wantStatus(t, http.StatusOK, "통합 모드 조회")
		modeBefore = str(t, res.JSON(t), "mode")
		if modeBefore == "" {
			t.Fatalf("통합 모드 값이 비어 있음 (본문: %s)", truncate(string(res.Body), 200))
		}
	})

	t.Run("01 물리 통합 1차 요청은 확인 토큰을 주고 아무것도 바꾸지 않는다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "지시72 통합모드 E-", 981)

		// 물리 통합, 토큰 없음 — 422 + 확장 멤버 세 개.
		// 하네스에 put 이 없어 본문을 싣는 메서드로 보낸다.
		res := env.client.postBody(http.MethodPut, "/api/v1/workspace/integration-mode",
			`{"mode":"physical","targetBuckets":["`+st.bucketID+`"]}`)
		e2eWantConfirmToken(t, res, "물리 통합 1차 요청")

		// 아무것도 바뀌지 않았어야 한다 — 통합 모드는 전역 값이고,
		// 1차는 마이그레이션 행도 만들지 않는다(핸들러 주석 174행).
		after := env.client.get("/api/v1/workspace/integration-mode")
		after.wantStatus(t, http.StatusOK, "1차 뒤 통합 모드 조회")
		if got := str(t, after.JSON(t), "mode"); got != modeBefore {
			t.Errorf("1차 요청 뒤 통합 모드 = %q, 요청 전 %q 와 같아야 한다 (1차는 실행하지 않는다)",
				got, modeBefore)
		}
	})

	t.Run("02 물리 통합은 소스 2개 미만과 틀린 토큰을 거부한다", func(t *testing.T) {
		if st.bucketID == "" {
			t.Fatal("이전 단계에서 버킷을 못 만들음 — 위 단계 실패를 먼저 고쳐야 한다")
		}

		// 소스 1개 — 핸들러 116행이 2개 이상을 요구하므로 토큰 확인보다 먼저 400이다.
		few := env.client.post("/api/v1/migration/physical", map[string]any{
			"sourceBuckets": []string{st.bucketID},
		})
		few.wantStatus(t, http.StatusBadRequest, "소스 1개 병합")
		// 문제 응답 표준 칸이 실려 있는지 본다 (확장 멤버는 이 경로는 싣지 않는다).
		fewBody := few.JSON(t)
		if got := num(t, fewBody, "status"); got != 400 {
			t.Errorf("소스 1개 병합 status = %v, 기대 400", got)
		}
		if str(t, fewBody, "type") == "" {
			t.Error("소스 1개 병합 응답에 문제 응답 type 이 없음")
		}
		if detail := str(t, fewBody, "detail"); detail == "" {
			t.Error("소스 1개 병합 응답에 사유(detail)가 없음")
		}

		// 소스 2개, 토큰 없음 — 422 + 확장 멤버 세 개 (핸들러 132행).
		secondID := env.e2eCreateBucket(t, "지시72 통합모드 E2-", 982)
		first := env.client.post("/api/v1/migration/physical", map[string]any{
			"sourceBuckets": []string{st.bucketID, secondID},
		})
		e2eWantConfirmToken(t, first, "물리 통합 1차 요청(소스 2개)")

		// 소스 2개에 미리보기가 실리는지 — 실제 코드가 싣는 키만 본다
		// (migrationhandler.buildPreview: sources[{bucketId,nodeCount,edgeCount}]).
		preview, _ := first.JSON(t)["preview"].(map[string]any)
		sources, _ := preview["sources"].([]any)
		if len(sources) != 2 {
			t.Errorf("미리보기 sources 수 = %d, 기대 2 (본문: %s)",
				len(sources), truncate(string(first.Body), 400))
		}

		// 틀린 토큰 — 핸들러 148행이 조합 검사를 하고 150행에서 422를 내보낸다
		// (문제 코드 physical-integration-forbidden). 확장 멤버는 싣지 않는다.
		bad := env.client.post("/api/v1/migration/physical", map[string]any{
			"sourceBuckets": []string{st.bucketID, secondID},
			"confirmToken":  "지시72-틀린-토큰",
		})
		bad.wantStatus(t, http.StatusUnprocessableEntity, "물리 통합 틀린 토큰")
		badBody := bad.JSON(t)
		if got := num(t, badBody, "status"); got != 422 {
			t.Errorf("틀린 토큰 status = %v, 기대 422", got)
		}
		if got := str(t, badBody, "title"); got == "" {
			t.Errorf("틀린 토큰 응답에 문제 응답 제목이 없음 (본문: %s)",
				truncate(string(bad.Body), 300))
		}
		if detail := str(t, badBody, "detail"); detail == "" {
			t.Error("틀린 토큰 응답에 사유(detail)가 없음")
		}
	})

	t.Run("03 없는 마이그레이션 ID 는 복원·조회에서 404다", func(t *testing.T) {
		// 존재하지 않는 고유 ID — 다른 실행의 잡과 겹치지 않게 만든다.
		// e2eUniqueSuffix 는 t.Name() 이라 '/' 가 들어가 경로에 못 쓴다.
		// 여기서는 단계 이름과 버킷 ID(실행마다 새로 온다)로 충분히 고유하다.
		missing := "mig-ZZD58-" + st.bucketID
		if len(missing) < 8 {
			t.Fatalf("마이그레이션 ID 를 못 만들음 (버킷: %q)", st.bucketID)
		}

		// 복원 — 핸들러 477행이 행 없음을 보고 404를 낸다.
		res := env.client.post("/api/v1/migration/restore-logical", map[string]any{
			"migrationId": missing,
		})
		res.wantStatus(t, http.StatusNotFound, "없는 마이그레이션 복원")
		restoreBody := res.JSON(t)
		if got := num(t, restoreBody, "status"); got != 404 {
			t.Errorf("없는 마이그레이션 복원 status = %v, 기대 404", got)
		}
		if str(t, restoreBody, "type") == "" {
			t.Error("없는 마이그레이션 복원 응답에 문제 응답 type 이 없음")
		}

		// 진행 상태 조회 — 핸들러 613행이 행 없음을 보고 404를 낸다.
		got := env.client.get("/api/v1/migration/" + missing)
		got.wantStatus(t, http.StatusNotFound, "없는 마이그레이션 조회")
		getBody := got.JSON(t)
		if got := num(t, getBody, "status"); got != 404 {
			t.Errorf("없는 마이그레이션 조회 status = %v, 기대 404", got)
		}
		if str(t, getBody, "type") == "" {
			t.Error("없는 마이그레이션 조회 응답에 문제 응답 type 이 없음")
		}
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}
