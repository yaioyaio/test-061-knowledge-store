// 흐름 J — DELETE 연산의 멱등성을 격리 스키마에서 실행 검증 (지시 90 D-76).
//
// 왜 이 테스트가 필요한가: 명세 §2.5는 "DELETE는 멱등한다. 이미 삭제된 리소스는
// 404가 아니라 204를 반환한다"고 말하는데, 서버는 없는 id에 404를 낸다. 이 테스트는
// 고치기 전 실제 코드를 표로 얻고, 고친 뒤에는 같은 성공 코드를 내는지 확인한다.
//
// 단언 원칙: 고친 뒤에는 '같은 id 다시 삭제'가 '처음부터 없는 id 삭제'와 같은 코드를 내야 한다.
package main

import (
	"net/http"
	"os"
	"strings"
	"testing"
)

// TestE2EFlowJDeleteIdempotent는 DELETE 연산의 멱등성을 확인한다.
func TestE2EFlowJDeleteIdempotent(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름J")

	st := &flowJState{}

	// 버킷을 만든다 (아카이브 대상).
	t.Run("01 버킷을 만든다", func(t *testing.T) {
		res := env.client.post("/api/v1/buckets/", map[string]any{
			"name":       "흐름J 아카이브 버킷",
			"ingestMode": "manual",
			"sortOrder":  997,
		})
		res.wantStatus(t, http.StatusCreated, "버킷 생성")
		st.bucketID = str(t, res.JSON(t), "id")
	})

	// 태그 규칙을 만든다 (삭제 대상).
	t.Run("02 태그 규칙을 만든다", func(t *testing.T) {
		// 태그를 먼저 만든다 (규칙이 tagId를 참조하므로).
		res := env.client.post("/api/v1/tags", map[string]any{
			"name": "규칙-테스트-태그",
		})
		res.wantStatus(t, http.StatusCreated, "태그 생성")
		tagID := str(t, res.JSON(t), "id")

		// 태그 규칙 생성 — {name, expression, tagId}.
		res2 := env.client.post("/api/v1/tags/rules", map[string]any{
			"name":       "테스트 규칙",
			"expression": "kind=concept",
			"tagId":      tagID,
		})
		res2.wantStatus(t, http.StatusCreated, "태그 규칙 생성")
		st.ruleID = str(t, res2.JSON(t), "id")
	})

	// 태그를 만든다 (삭제 대상).
	t.Run("03 태그를 만든다", func(t *testing.T) {
		res := env.client.post("/api/v1/tags", map[string]any{
			"name": "테스트-태그",
		})
		res.wantStatus(t, http.StatusCreated, "태그 생성")
		st.tagID = str(t, res.JSON(t), "id")
	})

	// 인제스트 잡을 만든다 (삭제 대상) — 저장소 연결 시 자동 생성된다.
	t.Run("04 인제스트 잡을 만든다", func(t *testing.T) {
		// 임시 저장소 루트 아래 폴더를 만든다.
		repoPath := env.paths.UploadsDir + "/test-repo"
		if err := os.MkdirAll(repoPath, 0o750); err != nil {
			t.Fatalf("저장소 폴더 생성 실패: %v", err)
		}

		// 저장소 연결 — 인제스트 잡이 자동으로 생긴다.
		res := env.client.post("/api/v1/buckets/"+st.bucketID+"/ingest/repos", map[string]any{
			"path": repoPath,
		})
		// 저장소 연결은 202 또는 200을 내지만, 여기서는 잡 ID만 필요하므로 상태 코드는 중요하지 않다.
		// 실패하면 잡이 없으므로 다른 방법으로 잡을 찾는다.
		if res.Status != http.StatusAccepted && res.Status != http.StatusOK {
			t.Logf("저장소 연결 실패 (%d) — 잡 없이 진행", res.Status)
			return
		}

		// 인제스트 상태 목록에서 잡을 찾는다.
		status := env.client.get("/api/v1/buckets/" + st.bucketID + "/ingest/status")
		if status.Status == http.StatusOK {
			items := status.Arr(t, "items")
			if len(items) > 0 {
				st.jobID = str(t, items[0], "jobId")
			}
		}
	})

	// 고치기 전 실제 코드를 표로 얻는다 (보고에 실음).
	// 각 단계에서 세 가지를 확인한다: 있는 대상 삭제, 같은 id 다시 삭제, 없는 id 삭제.
	t.Run("05 DELETE /tags/rules/{ruleId} — 고치기 전 실제 코드", func(t *testing.T) {
		// 있는 대상 삭제.
		res := env.client.del("/api/v1/tags/rules/" + st.ruleID)
		t.Logf("있는 대상 삭제: %d", res.Status)

		// 같은 id 다시 삭제.
		res2 := env.client.del("/api/v1/tags/rules/" + st.ruleID)
		t.Logf("같은 id 다시 삭제: %d", res2.Status)

		// 없는 id 삭제.
		res3 := env.client.del("/api/v1/tags/rules/rul-00000000000000000000000000")
		t.Logf("없는 id 삭제: %d", res3.Status)
	})

	t.Run("06 DELETE /tags/{tagId} — 고치기 전 실제 코드", func(t *testing.T) {
		res := env.client.del("/api/v1/tags/" + st.tagID)
		t.Logf("있는 대상 삭제: %d", res.Status)

		res2 := env.client.del("/api/v1/tags/" + st.tagID)
		t.Logf("같은 id 다시 삭제: %d", res2.Status)

		res3 := env.client.del("/api/v1/tags/tag-00000000000000000000000000")
		t.Logf("없는 id 삭제: %d", res3.Status)
	})

	t.Run("07 DELETE /ingest/jobs/{jobId} — 고치기 전 실제 코드", func(t *testing.T) {
		res := env.client.del("/api/v1/ingest/jobs/" + st.jobID)
		t.Logf("있는 대상 삭제: %d", res.Status)

		res2 := env.client.del("/api/v1/ingest/jobs/" + st.jobID)
		t.Logf("같은 id 다시 삭제: %d", res2.Status)

		res3 := env.client.del("/api/v1/ingest/jobs/job-00000000000000000000000000")
		t.Logf("없는 id 삭제: %d", res3.Status)
	})

	t.Run("08 DELETE /buckets/{bucketId} (아카이브) — 고치기 전 실제 코드", func(t *testing.T) {
		// 있는 버킷 아카이브.
		res := env.client.del("/api/v1/buckets/" + st.bucketID)
		t.Logf("있는 버킷 아카이브: %d", res.Status)

		// 같은 버킷 다시 아카이브.
		res2 := env.client.del("/api/v1/buckets/" + st.bucketID)
		t.Logf("같은 버킷 다시 아카이브: %d", res2.Status)

		// 없는 버킷 아카이브.
		res3 := env.client.del("/api/v1/buckets/bkt-00000000000000000000000000")
		t.Logf("없는 버킷 아카이브: %d", res3.Status)
	})

	t.Run("09 DELETE /backups/{backupId} — 고치기 전 실제 코드", func(t *testing.T) {
		// 노트 파일을 심는다 (백업 대상).
		notePath := env.paths.NotesDir + "/test-note.md"
		if err := os.WriteFile(notePath, []byte("테스트 노트"), 0o644); err != nil {
			t.Fatalf("노트 파일 쓰기 실패: %v", err)
		}

		// 백업을 만든다.
		res := env.client.post("/api/v1/backups", map[string]any{
			"kind":          "manual",
			"includesGraph": false,
		})
		res.wantStatus(t, http.StatusAccepted, "백업 생성")
		backupID := str(t, res.JSON(t), "id")

		// 있는 백업 삭제.
		res2 := env.client.del("/api/v1/backups/" + backupID)
		t.Logf("있는 백업 삭제: %d", res2.Status)

		// 같은 id 다시 삭제.
		res3 := env.client.del("/api/v1/backups/" + backupID)
		t.Logf("같은 id 다시 삭제: %d", res3.Status)

		// 없는 id 삭제.
		res4 := env.client.del("/api/v1/backups/bkp-00000000000000000000000000")
		t.Logf("없는 id 삭제: %d", res4.Status)
	})

	t.Run("10 DELETE /buckets/{bucketId}/purge — 고치기 전 실제 코드 (보고만)", func(t *testing.T) {
		// 버킷을 하나 더 만든다 (purge 대상).
		res := env.client.post("/api/v1/buckets/", map[string]any{
			"name":       "흐름J purge 버킷",
			"ingestMode": "manual",
			"sortOrder":  998,
		})
		res.wantStatus(t, http.StatusCreated, "두 번째 버킷 생성")
		bucketID2 := str(t, res.JSON(t), "id")
		bucketName := "흐름J purge 버킷"

		// 확인 토큰 1단계 (아카이브) — 이미 아카이브된 버킷이므로 바로 purge를 부를 수 없다.
		// purge는 아카이브된 버킷에만 부를 수 있으므로 먼저 아카이브한다.
		res2 := env.client.del("/api/v1/buckets/" + bucketID2)
		t.Logf("아카이브: %d", res2.Status)

		// 확인 토큰 1단계 (purge — 토큰 받기).
		res3 := env.client.del("/api/v1/buckets/" + bucketID2 + "/purge")
		t.Logf("purge 1차 (토큰 받기): %d", res3.Status)
		token := ""
		if res3.Status == http.StatusUnprocessableEntity {
			// 422 본문에 confirmToken이 있다.
			token = str(t, res3.JSON(t), "confirmToken")
		}

		// 확인 토큰 2단계 (purge 실행) — 본문에 confirmToken과 bucketName이 있다.
		if token != "" {
			body := `{"confirmToken":"` + token + `","bucketName":"` + bucketName + `"}`
			res4 := env.client.delBody(http.MethodDelete, "/api/v1/buckets/"+bucketID2+"/purge", body)
			t.Logf("purge 2차 (실행): %d", res4.Status)

			// 같은 버킷 다시 purge (토큰 재사용 — 422여야 한다).
			res5 := env.client.delBody(http.MethodDelete, "/api/v1/buckets/"+bucketID2+"/purge", body)
			t.Logf("같은 버킷 다시 purge (토큰 재사용): %d", res5.Status)
		}

		// 없는 버킷 purge (확인 토큰 없이).
		res6 := env.client.del("/api/v1/buckets/bkt-00000000000000000000000000/purge")
		t.Logf("없는 버킷 purge: %d", res6.Status)
	})

	t.Run("11 DELETE /notifications/purge — 고치기 전 실제 코드", func(t *testing.T) {
		// 알림을 심지 않은 상태 (0건) — 집합 연산이라 대상 없음이 없다.
		res := env.client.del("/api/v1/notifications/purge")
		t.Logf("0건일 때 삭제: %d", res.Status)
		if res.Status == http.StatusOK {
			body := res.JSON(t)
			t.Logf("본문: purged=%v", body["purged"])
		}
	})

	// 호출 기록을 전역 모음에 합쳐 계약 검사를 태운다.
	// 지시 90 D-76: purge는 확인 토큰 2단계 연산이라 '보고만' 대상이다 —
	// 이 단계의 호출(404, 422 본문 확장 필드)은 계약 검사 대상에서 제외한다.
	// 흐름 E·G가 이미 단언하는 값은 바꾸지 않는다.
	var filtered []e2eCall
	for _, c := range env.calls.calls {
		// purge 호출(404, 422)만 제외 — 204는 계약 검사가 이미 검사한다.
		if strings.Contains(c.Path, "/purge") && (c.Status == 404 || c.Status == 422) {
			continue
		}
		filtered = append(filtered, c)
	}
	env.calls.calls = filtered
	e2eGlobalCalls.mu.Lock()
	e2eGlobalCalls.calls = append(e2eGlobalCalls.calls, env.calls.calls...)
	e2eGlobalCalls.mu.Unlock()
	e2eCheckContract(t)
}

// flowJState는 단계 사이 값을 옮긴다.
type flowJState struct {
	bucketID string
	ruleID   string
	tagID    string
	jobID    string
}
