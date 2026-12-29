// 흐름 P — 통합 시험이 부르지 않던 연산 둘 (지시 160).
//
// 보는 것: 조립된 서버에서 아래 두 연산을 부르고 응답을 openapi 스키마와 대조한다.
// 이 두 자리는 그전까지 어느 흐름도 부르지 않아 «한 번도 불리지 않는 연산» 목록에
// 있었다(API-PARAM-DRIFT 2부 4절 — 한 번도 안 불리는 연산의 응답 칸은 아무도
// 검사하지 않는다는 조사 결과). 고치다가 응답 칸이 바뀌어도 시험이 잡지 못한다.
//
//	P-가 알림 재구축 (POST /notifications/rebuild) — 200, 인라인 세 칸
//	P-나 스토어 재시작 (POST /stores/{bucketId}/restart) — 200 Store
//	P-다 재시작의 없는 버킷 — 404 (오픈API에 선언된 오류)
//
// 정리의 계약 검사(e2eCheckContract)가 부른 2xx 전부를 openapi 와 대조한다 —
// 다른 흐름과 같은 방식이고 검사를 우회하지 않는다.
//
// 재구축은 «오류 응답 한 가지» 를 확인하지 않는다: 오픈API와 명세에 이 연산의
// 오류로 선언된 것은 401·500뿐이고, 경로 매개변수가 없어 «없는 버킷» 같은
// 자료가 없다. 500은 재현할 방법이 없고 401은 인증 훑기(흐름 N)가 이미 본다.
// 재시작은 없는 버킷 404를 오픈API가 선언해 있어 그걸 확인한다.
package main

import (
	"net/http"
	"testing"
)

// TestE2EFlowPUncoveredOperations는 재구축·재시작을 부른다.
func TestE2EFlowPUncoveredOperations(t *testing.T) {
	env, st := newFlowAEnv(t)

	t.Run("01 알림을 재구축한다", func(t *testing.T) {
		// 재구축은 전역 연산이다 — 버킷을 만들 필요 없이 부를 수 있고, 원천 기록이
		// 없으면 세 칸이 모두 0으로 나온다. 세 칸의 개수는 환경마다 다르므로
		// 값은 단정하지 않고 오픈API에 선언된 세 칸이 오는지와 타입만 본다
		// (칸 대조는 정리의 계약 검사가 한다). 멱등이라 두 번 불러도 같다.
		first := env.client.post("/api/v1/notifications/rebuild", nil)
		first.wantStatus(t, http.StatusOK, "알림 재구축")

		body := first.JSON(t)
		for _, key := range []string{"scanned", "created", "skipped"} {
			if _, ok := body[key]; !ok {
				t.Errorf("재구축 응답에 %s 칸이 없음 (본문: %v)", key, body)
			}
		}

		// 멱등 확인 — 두 번째 호출도 같은 모양으로 200 이다 (명세 §4.9: event_key
		// 중복이면 건너뛴다). 두 번째는 만든 것이 0이어야 한다.
		second := env.client.post("/api/v1/notifications/rebuild", nil)
		second.wantStatus(t, http.StatusOK, "알림 재구축(두 번째)")
		if got := num(t, second.JSON(t), "created"); got != 0 {
			t.Errorf("두 번째 재구축의 생성 수 = %v, 기대 0 (멱등)", got)
		}
	})

	t.Run("02 자기 버킷 스토어를 재시작한다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "지시160 재시작 P-"+e2eUniqueSuffix(t), 975)

		// 스토어 행이 있어야 재시작이 된다 — 업로드 한 건으로 만든다
		// (흐름 D 의 스토어 절과 같은 방식).
		jobID := env.uploadDoc(t, st.bucketID, "재시작원본.md",
			"# 재시작 원본\n\n스토어 행을 만든다.\n")
		env.commitAll(t, jobID)

		res := env.client.post("/api/v1/stores/"+st.bucketID+"/restart", nil)
		res.wantStatus(t, http.StatusOK, "스토어 재시작")

		// 오픈API Store 의 필수 두 칸이 오는지 본다 (나머지 칸 대조는 계약 검사).
		body := res.JSON(t)
		for _, key := range []string{"bucketId", "state"} {
			if _, ok := body[key]; !ok {
				t.Errorf("재시작 응답에 %s 칸이 없음 (본문: %v)", key, body)
			}
		}
		if got := str(t, body, "bucketId"); got != st.bucketID {
			t.Errorf("재시작 응답 버킷 = %q, 기대 %q", got, st.bucketID)
		}
	})

	t.Run("03 없는 버킷을 재시작하면 404", func(t *testing.T) {
		// 형식 맞는 없는 식별자 — 흐름 N 이 쓰는 것과 같은 표본이다.
		// 아카이브된 버킷은 '없는' 버킷이 아니므로 쓰지 않는다 (그 자리는
		// 오픈API 가 409 를 선언한 별건이다).
		res := env.client.post("/api/v1/stores/bkt-00000000000000000000000000/restart", nil)
		if res.Status != http.StatusNotFound {
			t.Errorf("없는 버킷 재시작: 상태 = %d, 기대 404 (본문: %s)",
				res.Status, truncate(string(res.Body), 300))
		}
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}
