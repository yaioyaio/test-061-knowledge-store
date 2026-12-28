// 흐름 J — DELETE 연산의 멱등성을 격리 스키마에서 단언으로 검증한다 (지시 90 D-76, 지시 91 D-77).
//
// 규칙 (명세 §2.5): 단일 리소스를 지우는 DELETE는 대상이 없거나 이미 지워졌으면
// 그 연산의 성공 코드를 그대로 낸다(본문 없는 연산은 204). 404를 내지 않는다.
// 예외: 본문을 돌려주는 삭제(버킷 아카이브)는 이미 아카이브된 대상에 200과 현재
// 상태를, 없는 대상에 404를 낸다.
//
// 지시 91 D-77: 이 파일은 '기록'(t.Logf)이 아니라 '단언'(t.Errorf)으로 쓴다.
// 모든 호출이 계약 검사를 탄다(제외 코드 없음).
package main

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// TestE2EFlowJDeleteIdempotent는 DELETE 연산의 멱등성을 단언으로 확인한다.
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

		// 남아 있을 태그 하나 — '없는 id 삭제'가 다른 행을 건드리지 않는지
		// 건수로 확인하기 위한 대조군이다.
		res2 := env.client.post("/api/v1/tags", map[string]any{
			"name": "테스트-태그-잔여",
		})
		res2.wantStatus(t, http.StatusCreated, "잔여 태그 생성")
		st.keepTagID = str(t, res2.JSON(t), "id")
	})

	// 인제스트 잡을 만든다 (삭제 대상) — 저장소 연결이 잡을 만들고 202 로 jobId 를 돌려준다.
	t.Run("04 인제스트 잡을 만든다", func(t *testing.T) {
		// 저장소 경로 검증이 REPO_ROOT 를 본다 (미설정이면 전부 422 '저장소 루트 미설정').
		// 임시 폴더만 쓰고 값은 읽거나 출력하지 않는다.
		repoRoot := t.TempDir()
		t.Setenv("REPO_ROOT", repoRoot)

		repoPath := filepath.Join(repoRoot, "test-repo")
		if err := os.MkdirAll(repoPath, 0o750); err != nil {
			t.Fatalf("저장소 폴더 생성 실패: %v", err)
		}

		// 저장소 연결 — 잡이 만들어지고 202 와 함께 jobId 가온다.
		// 워커는 이 조립에 없으므로 잡은 queued 로 남는다 (취소 가능 상태).
		res := env.client.post("/api/v1/buckets/"+st.bucketID+"/ingest/repos", map[string]any{
			"path": repoPath,
		})
		res.wantStatus(t, http.StatusAccepted, "저장소 연결")
		body := res.JSON(t)
		if got := str(t, body, "status"); got != "queued" {
			t.Errorf("저장소 연결 본문 status = %q, 기대 'queued'", got)
		}
		st.jobID = str(t, body, "jobId")
		if st.jobID == "" {
			t.Error("저장소 연결 응답에 jobId 가 없음")
		}
	})

	// ── DELETE 멱등 단언 (지시 91 (나)) ────────────────────────────────────
	// 각 연산마다: 있는 대상 삭제 = 성공 코드, 같은 id 다시 삭제 = 같은 성공
	// 코드, 처음부터 없는 id 삭제 = 같은 성공 코드. 그리고 삭제가 실제로 일어났음을
	// 목록·단건 조회로 확인하고, '없는 id 삭제'가 다른 행을 건드리지 않았음을
	// 목록 건수로 확인한다.

	t.Run("05 DELETE /tags/rules/{ruleId} — 멱등", func(t *testing.T) {
		// 있는 대상 삭제 = 204.
		res := env.client.del("/api/v1/tags/rules/" + st.ruleID)
		res.wantStatus(t, http.StatusNoContent, "태그 규칙 삭제")

		// 삭제가 실제로 일어났음 — 목록에서 사라짐.
		list := env.client.get("/api/v1/tags/rules")
		list.wantStatus(t, http.StatusOK, "태그 규칙 목록")
		for _, it := range list.Arr(t, "rules") {
			if str0(it, "id") == st.ruleID {
				t.Errorf("삭제 후 목록에 규칙(%s)이 남아 있음", st.ruleID)
			}
		}

		// 같은 id 다시 삭제 = 204 (멱등).
		res2 := env.client.del("/api/v1/tags/rules/" + st.ruleID)
		res2.wantStatus(t, http.StatusNoContent, "태그 규칙 다시 삭제")
		if len(res2.Body) != 0 {
			t.Errorf("태그 규칙 다시 삭제 본문 = %d바이트, 204는 본문이 없어야 함", len(res2.Body))
		}

		// 처음부터 없는 id 삭제 = 204 (멱등).
		res3 := env.client.del("/api/v1/tags/rules/trr-00000000000000000000000000")
		res3.wantStatus(t, http.StatusNoContent, "없는 태그 규칙 삭제")
		if len(res3.Body) != 0 {
			t.Errorf("없는 태그 규칙 삭제 본문 = %d바이트, 204는 본문이 없어야 함", len(res3.Body))
		}

		// 없는 id 삭제가 다른 행을 건드리지 않음 — 삭제 전후 목록 건수가 같아야 한다.
		list2 := env.client.get("/api/v1/tags/rules")
		list2.wantStatus(t, http.StatusOK, "태그 규칙 목록 재조회")
		before := len(list.Arr(t, "rules"))
		after := len(list2.Arr(t, "rules"))
		if before != after {
			t.Errorf("없는 id 삭제 전후 규칙 목록 건수 = %d→%d, 같아야 함 (다른 행 건드림)", before, after)
		}
	})

	t.Run("06 DELETE /tags/{tagId} — 멱등", func(t *testing.T) {
		// 있는 대상 삭제 = 204.
		res := env.client.del("/api/v1/tags/" + st.tagID)
		res.wantStatus(t, http.StatusNoContent, "태그 삭제")

		// 삭제가 실제로 일어났음 — 목록에서 사라짐.
		list := env.client.get("/api/v1/tags")
		list.wantStatus(t, http.StatusOK, "태그 목록")
		for _, it := range list.Arr(t, "items") {
			if str0(it, "id") == st.tagID {
				t.Errorf("삭제 후 목록에 태그(%s)가 남아 있음", st.tagID)
			}
		}

		// 같은 id 다시 삭제 = 204 (멱등).
		res2 := env.client.del("/api/v1/tags/" + st.tagID)
		res2.wantStatus(t, http.StatusNoContent, "태그 다시 삭제")
		if len(res2.Body) != 0 {
			t.Errorf("태그 다시 삭제 본문 = %d바이트, 204는 본문이 없어야 함", len(res2.Body))
		}

		// 처음부터 없는 id 삭제 = 204 (멱등).
		res3 := env.client.del("/api/v1/tags/tag-00000000000000000000000000")
		res3.wantStatus(t, http.StatusNoContent, "없는 태그 삭제")
		if len(res3.Body) != 0 {
			t.Errorf("없는 태그 삭제 본문 = %d바이트, 204는 본문이 없어야 함", len(res3.Body))
		}

		// 없는 id 삭제가 다른 행을 건드리지 않음 — 대조군 태그가 그대로 남아 있고
		// 삭제 전후 건수가 같아야 한다.
		list2 := env.client.get("/api/v1/tags")
		list2.wantStatus(t, http.StatusOK, "태그 목록 재조회")
		before := len(list.Arr(t, "items"))
		after := len(list2.Arr(t, "items"))
		if before != after {
			t.Errorf("없는 id 삭제 전후 태그 목록 건수 = %d→%d, 같아야 함 (다른 행 건드림)", before, after)
		}
		var kept bool
		for _, it := range list2.Arr(t, "items") {
			if str0(it, "id") == st.keepTagID {
				kept = true
			}
		}
		if !kept {
			t.Errorf("없는 id 삭제 후 대조군 태그(%s)가 목록에서 사라짐", st.keepTagID)
		}
	})

	t.Run("07 DELETE /ingest/jobs/{jobId} — 멱등", func(t *testing.T) {
		// 취소 가능 상태는 'queued' 하나다 (취소 불가 상태의 409는 지시 90대로 유지 —
		// 단위 테스트 TestCancelRunningJobConflict 가 지킨다). 조립에 실제 ExecRunner가
		// 들어가므로 저장소 연결 잡은 워커가 상태를 옮겨 'queued'가 아닐 수 있다.
		// 격리 스키마의 이 행만 취소 가능한 상태로 맞춰 측정을 결정적으로 만든다
		// (테스트 픽스처 — 격리 스키마 밖에는 닿지 않는다).
		fctx, fcancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer fcancel()
		if _, err := env.pool.Exec(fctx,
			`UPDATE ingest_job SET state = 'queued', finished_at = NULL WHERE id = $1`,
			st.jobID); err != nil {
			t.Fatalf("잡 상태 픽스처 설정 실패: %v", err)
		}

		// 있는 대상(queued 잡) 삭제 = 204.
		res := env.client.del("/api/v1/ingest/jobs/" + st.jobID)
		res.wantStatus(t, http.StatusNoContent, "인제스트 잡 취소")
		if len(res.Body) != 0 {
			t.Errorf("인제스트 잡 취소 본문 = %d바이트, 204는 본문이 없어야 함", len(res.Body))
		}

		// 취소가 실제로 일어났음 — 단건 조회로 상태를 확인한다.
		one := env.client.get("/api/v1/ingest/jobs/" + st.jobID)
		one.wantStatus(t, http.StatusOK, "인제스트 잡 단건 조회")
		if got := str(t, one.JSON(t), "state"); got != "cancelled" {
			t.Errorf("취소 후 잡 상태 = %q, 기대 'cancelled'", got)
		}

		// 같은 id 다시 삭제 = 204 (멱등 — 지시 91 (나). 이미 취소된 잡은
		// '이미 지워진 리소스'이므로 성공 코드를 그대로 낸다).
		res2 := env.client.del("/api/v1/ingest/jobs/" + st.jobID)
		res2.wantStatus(t, http.StatusNoContent, "인제스트 잡 다시 취소")
		if len(res2.Body) != 0 {
			t.Errorf("인제스트 잡 다시 취소 본문 = %d바이트, 204는 본문이 없어야 함", len(res2.Body))
		}

		// 다시 불렀을 때 상태·종료 시각이 바뀌지 않았는지 — finished_at 불변.
		one2 := env.client.get("/api/v1/ingest/jobs/" + st.jobID)
		one2.wantStatus(t, http.StatusOK, "인제스트 잡 단건 재조회")
		if got := str(t, one2.JSON(t), "state"); got != "cancelled" {
			t.Errorf("다시 취소 후 잡 상태 = %q, 기대 'cancelled'", got)
		}
		if got, want := str(t, one2.JSON(t), "finishedAt"), str(t, one.JSON(t), "finishedAt"); got != want {
			t.Errorf("다시 취소 후 finishedAt = %q, 첫 취소와 다름(%q) — 값을 다시 썼는지 확인", got, want)
		}

		// 처음부터 없는 id 삭제 = 204 (멱등).
		res3 := env.client.del("/api/v1/ingest/jobs/job-00000000000000000000000000")
		res3.wantStatus(t, http.StatusNoContent, "없는 인제스트 잡 취소")
		if len(res3.Body) != 0 {
			t.Errorf("없는 인제스트 잡 취소 본문 = %d바이트, 204는 본문이 없어야 함", len(res3.Body))
		}

		// 없는 id 취소가 다른 행을 건드리지 않음 — 원래 잡이 그대로 남아 있어야 한다.
		one3 := env.client.get("/api/v1/ingest/jobs/" + st.jobID)
		one3.wantStatus(t, http.StatusOK, "없는 id 취소 후 잡 단건 조회")
		if got := str(t, one3.JSON(t), "state"); got != "cancelled" {
			t.Errorf("없는 id 취소 후 잡 상태 = %q, 기대 'cancelled' (다른 행 건드림)", got)
		}
	})

	t.Run("08 DELETE /backups/{backupId} — 멱등", func(t *testing.T) {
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

		// 있는 대상 삭제 = 204.
		res2 := env.client.del("/api/v1/backups/" + backupID)
		res2.wantStatus(t, http.StatusNoContent, "백업 삭제")
		if len(res2.Body) != 0 {
			t.Errorf("백업 삭제 본문 = %d바이트, 204는 본문이 없어야 함", len(res2.Body))
		}

		// 삭제가 실제로 일어났음 — 목록에서 사라지고 백업 폴더도 없어진다.
		list := env.client.get("/api/v1/backups/")
		list.wantStatus(t, http.StatusOK, "백업 목록")
		for _, it := range list.Arr(t, "items") {
			if str0(it, "id") == backupID {
				t.Errorf("삭제 후 목록에 백업(%s)이 남아 있음", backupID)
			}
		}
		backupDir := filepath.Join(env.paths.BackupRoot, backupID)
		if _, err := os.Stat(backupDir); !os.IsNotExist(err) {
			t.Errorf("삭제 후 백업 폴더가 남아 있음: %v", err)
		}

		// 같은 id 다시 삭제 = 204 (멱등).
		res3 := env.client.del("/api/v1/backups/" + backupID)
		res3.wantStatus(t, http.StatusNoContent, "백업 다시 삭제")
		if len(res3.Body) != 0 {
			t.Errorf("백업 다시 삭제 본문 = %d바이트, 204는 본문이 없어야 함", len(res3.Body))
		}

		// 다시 불러도 목록이 그대로다 (이미 없는 것을 지워 다른 것이 늘거나 줄지 않음).
		list2 := env.client.get("/api/v1/backups/")
		list2.wantStatus(t, http.StatusOK, "백업 목록 재조회")
		if len(list.Arr(t, "items")) != len(list2.Arr(t, "items")) {
			t.Errorf("백업 다시 삭제 전후 목록 건수가 달라짐")
		}

		// 처음부터 없는 id 삭제 = 204 (멱등).
		res4 := env.client.del("/api/v1/backups/bkp-00000000000000000000000000")
		res4.wantStatus(t, http.StatusNoContent, "없는 백업 삭제")
		if len(res4.Body) != 0 {
			t.Errorf("없는 백업 삭제 본문 = %d바이트, 204는 본문이 없어야 함", len(res4.Body))
		}
	})

	// ── 버킷 아카이브 멱등 (본문 있는 삭제 — 예외) ─────────────────────────

	t.Run("09 DELETE /buckets/{bucketId} (아카이브) — 멱등 예외", func(t *testing.T) {
		// 처음 = 200 + 본문.
		res := env.client.del("/api/v1/buckets/" + st.bucketID)
		res.wantStatus(t, http.StatusOK, "버킷 아카이브")
		first := res.JSON(t)
		if got := str(t, first, "status"); got != "archived" {
			t.Errorf("첫 아카이브 본문 status = %q, 기대 'archived'", got)
		}
		firstArchivedAt := str(t, first, "archivedAt")
		if firstArchivedAt == "" {
			t.Error("첫 아카이브 본문에 archivedAt이 없음")
		}

		// 다시 = 200 + 본문 (상태가 아카이브임을 본문 필드로).
		res2 := env.client.del("/api/v1/buckets/" + st.bucketID)
		res2.wantStatus(t, http.StatusOK, "버킷 아카이브 다시")
		second := res2.JSON(t)
		if got := str(t, second, "status"); got != "archived" {
			t.Errorf("두 번째 아카이브 본문 status = %q, 기대 'archived'", got)
		}
		// 다시 불렀을 때 archived 시각 등 값이 바뀌지 않는지 — 처음 본문과 같은지.
		if got := str(t, second, "archivedAt"); got != firstArchivedAt {
			t.Errorf("다시 아카이브 후 archivedAt = %q, 첫 호출과 다름(%q) — 값이 바뀌었는지 확인", got, firstArchivedAt)
		}

		// 없는 id = 404 (problem 형식).
		res3 := env.client.del("/api/v1/buckets/bkt-00000000000000000000000000")
		res3.wantStatus(t, http.StatusNotFound, "없는 버킷 아카이브")
		// 본문이 problem 형식인지 — 계약 검사가 검사하지만 여기서도 확인.
		body3 := res3.JSON(t)
		if got := num(t, body3, "status"); got != 404 {
			t.Errorf("없는 버킷 아카이브 본문 status = %v, 기대 404", got)
		}
	})

	// ── purge 멱등 (지시 91 (가) — 없거나 이미 purge면 확인 없이 204) ──────

	t.Run("10 DELETE /buckets/{bucketId}/purge — 멱등", func(t *testing.T) {
		// 버킷을 하나 더 만든다 (purge 대상).
		res := env.client.post("/api/v1/buckets/", map[string]any{
			"name":       "흐름J purge 버킷",
			"ingestMode": "manual",
			"sortOrder":  998,
		})
		res.wantStatus(t, http.StatusCreated, "두 번째 버킷 생성")
		bucketID2 := str(t, res.JSON(t), "id")
		bucketName := "흐름J purge 버킷"

		// 활성 버킷 = 409.
		resActive := env.client.del("/api/v1/buckets/" + bucketID2 + "/purge")
		resActive.wantStatus(t, http.StatusConflict, "활성 버킷 purge")

		// 아카이브한다.
		resArch := env.client.del("/api/v1/buckets/" + bucketID2)
		resArch.wantStatus(t, http.StatusOK, "purge 대상 아카이브")

		// 아카이브 뒤 1차 = 422 + confirmToken.
		res1 := env.client.del("/api/v1/buckets/" + bucketID2 + "/purge")
		res1.wantStatus(t, http.StatusUnprocessableEntity, "purge 1차 (토큰 받기)")
		token := str(t, res1.JSON(t), "confirmToken")
		if token == "" {
			t.Fatal("purge 1차 응답에 confirmToken이 없음")
		}

		// 틀린 이름 2차 = 422이고 아무것도 바꾸지 않는다.
		badBody := `{"confirmToken":"` + token + `","bucketName":"틀린-이름"}`
		res2 := env.client.delBody(http.MethodDelete, "/api/v1/buckets/"+bucketID2+"/purge", badBody)
		res2.wantStatus(t, http.StatusUnprocessableEntity, "purge 2차 (틀린 이름)")

		// 상태 그대로 확인 — 버킷 목록은 state='active' 만 돌려주므로
		// (buckethandler List) 아카이브 버킷은 목록에 없다. 대신 토큰 없는 1차 재호출로 본다:
		// 여전히 'archived' 라야 422+confirmToken 이 나오고, purge 됐다면 204,
		// 되돌아갔다면 409 이다.
		recheck := env.client.del("/api/v1/buckets/" + bucketID2 + "/purge")
		recheck.wantStatus(t, http.StatusUnprocessableEntity, "틀린 이름 실패 후 상태 재확인 (1차)")
		if str(t, recheck.JSON(t), "confirmToken") == "" {
			t.Error("틀린 이름 실패 후 1차 재호출에 confirmToken 이 없음 — 상태가 바뀌었을 가능성")
		}

		// 맞는 2차 = 204. 토큰은 일회용이므로 (conftoken.Consume) 틀린 이름
		// 시도에서 이미 소진됐다 — 새 토큰을 받아 쓴다.
		fresh := env.client.del("/api/v1/buckets/" + bucketID2 + "/purge")
		fresh.wantStatus(t, http.StatusUnprocessableEntity, "purge 새 토큰 받기")
		token2 := str(t, fresh.JSON(t), "confirmToken")
		if token2 == "" {
			t.Fatal("두 번째 1차 응답에 confirmToken 이 없음")
		}
		goodBody := `{"confirmToken":"` + token2 + `","bucketName":"` + bucketName + `"}`
		res3 := env.client.delBody(http.MethodDelete, "/api/v1/buckets/"+bucketID2+"/purge", goodBody)
		res3.wantStatus(t, http.StatusNoContent, "purge 2차 (실행)")

		// 그 뒤 같은 토큰으로 다시 = 204 (이미 purge 됨 — 지시 91 (가)).
		res4 := env.client.delBody(http.MethodDelete, "/api/v1/buckets/"+bucketID2+"/purge", goodBody)
		res4.wantStatus(t, http.StatusNoContent, "purge 같은 토큰 다시")

		// 토큰 없이 다시 = 204 (이미 purge 됨 — 확인 안 묻고 204).
		res5 := env.client.del("/api/v1/buckets/" + bucketID2 + "/purge")
		res5.wantStatus(t, http.StatusNoContent, "purge 토큰 없이 다시")

		// 처음부터 없는 버킷 = 204 (지시 91 (가) — 행 없음도 204).
		res6 := env.client.del("/api/v1/buckets/bkt-00000000000000000000000000/purge")
		res6.wantStatus(t, http.StatusNoContent, "없는 버킷 purge")

		// purge 뒤 알림이 한 건만 생겼는지 — 격리 스키마의 알림 목록으로 확인.
		ntfs := env.client.get("/api/v1/notifications?limit=100")
		ntfs.wantStatus(t, http.StatusOK, "알림 목록")
		var purgeNotifs int
		for _, it := range ntfs.Arr(t, "items") {
			if str0(it, "title") == "버킷 완전 삭제" {
				purgeNotifs++
			}
		}
		if purgeNotifs != 1 {
			t.Errorf("purge 알림 수 = %d, 기대 1 (두 번 나가면 안 됨)", purgeNotifs)
		}
	})

	// ── 알림 purge (집합 연산 — 대상 없음이 없다) ──────────────────────────

	t.Run("11 DELETE /notifications/purge — 0건", func(t *testing.T) {
		// 알림을 다 지운 상태에서 0건일 때 200 + purged 0.
		// 먼저 남은 알림을 싹 지운다 (집합 연산 — PurgeTokens 같은 것 잔여 없음).
		res0 := env.client.del("/api/v1/notifications/purge")
		res0.wantStatus(t, http.StatusOK, "알림 purge (정리)")

		res := env.client.del("/api/v1/notifications/purge")
		res.wantStatus(t, http.StatusOK, "알림 purge 0건")
		body := res.JSON(t)
		if got := num(t, body, "purged"); got != 0 {
			t.Errorf("0건일 때 purged = %v, 기대 0", got)
		}
	})

	// 호출 기록을 전역 모음에 합쳐 계약 검사를 태운다.
	// 지시 91 (나): 제외 코드 없음 — 흐름 J의 모든 호출이 계약 검사를 탄다.
	e2eGlobalCalls.mu.Lock()
	e2eGlobalCalls.calls = append(e2eGlobalCalls.calls, env.calls.calls...)
	e2eGlobalCalls.mu.Unlock()
	e2eCheckContract(t)
}

// flowJState는 단계 사이 값을 옮긴다.
type flowJState struct {
	bucketID  string
	ruleID    string
	tagID     string
	keepTagID string
	jobID     string
}
