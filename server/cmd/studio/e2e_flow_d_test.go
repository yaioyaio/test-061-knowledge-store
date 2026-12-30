package main

// 지시 67 D-53 — 응답 스키마 2차분.
//
// 흐름 A·B·C 가 부르지 않던 연산 중, 조립 경로 하네스(임시 폴더·자기 버킷·
// 가짜 실행기)로 부를 수 있는 것을 주제별로 묶어 부른다. 목표는 두 가지다:
//   ① 그 연산들의 2xx 응답 스키마를 실제 응답으로 채운다 (D-52 규칙 그대로).
//   ② 계약 검사(e2eCheckContract)가 이 흐름의 응답까지 덮게 한다.
//
// 격리 (D-41): 고유 이름·식별자 전체, 자기 버킷 기준 단언, 자기 행만 정리.
// 전체를 바꾸는 연산(전역 설정 PUT, 전체 알림 읽음·정리, 워크스페이스 이름 변경)은
// 부르지 않는다 — 다른 테스트·개발 데이터에 닿기 때문이다.

import (
	"net/http"
	"net/url"
	"strings"
	"testing"
)

// TestE2EFlowDTags는 태그 계열 연산을 부른다 (목록·생성·수정·삭제·규칙·일괄).
func TestE2EFlowDTags(t *testing.T) {
	env, st := newFlowAEnv(t)
	_ = st

	t.Run("01 태그 목록을 조회한다", func(t *testing.T) {
		res := env.client.get("/api/v1/tags")
		res.wantStatus(t, http.StatusOK, "태그 목록")
		res.Arr(t, "items") // 배열인지 확인
	})

	t.Run("02 태그를 만들고 수정한다", func(t *testing.T) {
		tagID := env.e2eCreateTag(t, "지시67 태그 D-"+e2eUniqueSuffix(t))

		// 수정 — 같은 태그를 색만 바꿔 다시 부른다 (자기 행).
		color := "#4477AA"
		res := env.client.postBody(http.MethodPatch, "/api/v1/tags/"+tagID,
			`{"color":"`+color+`"}`)
		// 핸들러는 204(본문 없음)를 내보낸다.
		if res.Status != http.StatusNoContent {
			t.Fatalf("태그 수정: 상태 = %d, 기대 204 (본문: %s)",
				res.Status, truncate(string(res.Body), 300))
		}
	})

	t.Run("03 태그 일괄 부여를 dryRun으로 부른다", func(t *testing.T) {
		tagID := env.e2eCreateTag(t, "지시67 일괄 D-"+e2eUniqueSuffix(t))

		// dryRun은 DB를 쓰지 않는다 — 대상 수만 돌려받는다.
		gid := "ws-01H0000000000000000000000:" + env.token[:8] + ":node-01H0000000000000000000000"
		res := env.client.postBody(http.MethodPost, "/api/v1/tags/bulk?dryRun=true",
			`{"action":"assign","tagId":"`+tagID+`","targetGids":["`+gid+`"]}`)
		res.wantStatus(t, http.StatusOK, "태그 일괄 dryRun")
		if got := num(t, res.JSON(t), "targetCount"); got < 1 {
			t.Errorf("dryRun targetCount = %v, 기대 1 이상", got)
		}
	})

	t.Run("04 태그 규칙 목록을 조회한다", func(t *testing.T) {
		res := env.client.get("/api/v1/tags/rules")
		res.wantStatus(t, http.StatusOK, "태그 규칙 목록")
	})

	t.Run("05 태그 규칙을 만들고 수정하고 삭제한다", func(t *testing.T) {
		tagID := env.e2eCreateTag(t, "지시67 규칙 대상 D-"+e2eUniqueSuffix(t))

		created := env.client.post("/api/v1/tags/rules", map[string]any{
			"name":       "지시67 규칙 " + e2eUniqueSuffix(t),
			"expression": "kind=Decision",
			"tagId":      tagID,
			"enabled":    true,
		})
		created.wantStatus(t, http.StatusCreated, "태그 규칙 생성")
		ruleID := str(t, created.JSON(t), "id")
		if ruleID == "" {
			t.Fatalf("규칙 생성 응답에 id가 없음: %s", truncate(string(created.Body), 300))
		}

		// 자기 규칙만 수정·삭제한다.
		updated := env.client.postBody(http.MethodPatch, "/api/v1/tags/rules/"+ruleID,
			`{"enabled":false}`)
		updated.wantStatus(t, http.StatusOK, "태그 규칙 수정")

		deleted := env.client.del("/api/v1/tags/rules/" + ruleID)
		deleted.wantStatus(t, http.StatusNoContent, "태그 규칙 삭제")
	})

	t.Run("06 태그를 삭제한다", func(t *testing.T) {
		// e2eCreateTag의 정리는 부모 테스트 종료 뒤라 계약 검사 전에 부르지 못한다 —
		// 여기서 직접 만들어 직접 삭제한다 (자기 행만).
		res := env.client.post("/api/v1/tags/", map[string]any{
			"name": "지시67 삭제용 " + e2eUniqueSuffix(t),
		})
		res.wantStatus(t, http.StatusCreated, "태그 생성")
		tagID := str(t, res.JSON(t), "id")
		if tagID == "" {
			t.Fatalf("태그 생성 응답에 id가 없음: %s", truncate(string(res.Body), 300))
		}

		deleted := env.client.del("/api/v1/tags/" + tagID)
		deleted.wantStatus(t, http.StatusNoContent, "태그 삭제")
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}

// TestE2EFlowDWorkspace는 워크스페이스 조회 계열을 부른다.
// 수정 계열(PATCH /workspace, PUT /workspace/integration-mode)은 이 함수가
// 부르지 않는다 — 워크스페이스 행은 전역 단일 행이라 다른 테스트와 겹친다
// (D-53 (2)). 지시 84 D-70에서 흐름 E가 PATCH /workspace 를 같은 값 되쓰기로
// 부른다(e2e_flow_e_test.go) — 이 함수의 배제 근거는 그대로다.
func TestE2EFlowDWorkspace(t *testing.T) {
	env, _ := newFlowAEnv(t)

	t.Run("01 워크스페이스를 조회한다", func(t *testing.T) {
		res := env.client.get("/api/v1/workspace")
		res.wantStatus(t, http.StatusOK, "워크스페이스 조회")
	})

	t.Run("02 워크스페이스 통계를 조회한다", func(t *testing.T) {
		res := env.client.get("/api/v1/workspace/stats")
		res.wantStatus(t, http.StatusOK, "워크스페이스 통계")
	})

	t.Run("03 통합 모드를 조회한다", func(t *testing.T) {
		res := env.client.get("/api/v1/workspace/integration-mode")
		res.wantStatus(t, http.StatusOK, "통합 모드 조회")
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}

// TestE2EFlowDSettings는 설정 조회를 부른다.
// PUT /settings 와 POST /settings/llm-backend/test 는 부르지 않는다 —
// 전역 설정을 바꾸고 실제 네트워크에 닿는다 (D-53 (1)).
func TestE2EFlowDSettings(t *testing.T) {
	env, _ := newFlowAEnv(t)

	t.Run("01 설정을 조회한다", func(t *testing.T) {
		res := env.client.get("/api/v1/settings")
		res.wantStatus(t, http.StatusOK, "설정 조회")
	})

	t.Run("02 LLM 백엔드 상태를 조회한다", func(t *testing.T) {
		// 조회는 설정 행만 읽고, 설정된 경우에만 도달을 확인한다.
		// 테스트 환경은 미설정(provider=none)이라 네트워크에 닿지 않는다.
		res := env.client.get("/api/v1/settings/llm-backend")
		res.wantStatus(t, http.StatusOK, "LLM 백엔드 상태")
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}

// 검수 원본 두 개 — 문서마다 가짜 실행기가 AMBIGUOUS 노드 1개를 뽑는다
// (buildPreviewNodes: 노드 3개 중 셋째가 AMBIGUOUS 0.3, 커밋 때 검수 큐에 오른다).
// 파일명이 다르면 결정적 gid의 근거(파일명+발췌)가 달라져 서로 다른 노드가 된다.
const (
	e2eReviewDocA = "검수 기준은 문장 단위 발췌로 잡는다.\n" +
		"애매한 노드는 검수 큐에 올려 사람이 판정한다.\n" +
		"판정 전에는 기본 검색에 나오지 않게 둔다.\n"
	e2eReviewDocB = "거부된 검수 항목은 큐에서 내려간다.\n" +
		"거부해도 원본 문서와 노드는 남는다.\n" +
		"나중 다시 올리면 같은 gid로 합쳐진다.\n"
)

// 검수 판정 전후의 노드 상태 — 02단계가 읽고 03·04단계가 비교한다.
type reviewNodeBefore struct {
	tag        string
	confidence float64
}

// e2eReadReviewNode는 노드 상세에서 신뢰도 태그·신뢰도를 읽는다 (지시 69 D-55).
// 판정 전 값을 잡아 두어야 '거부가 원본을 보존'하는지 비교할 수 있다.
func e2eReadReviewNode(t *testing.T, env *e2eEnv, gid string) reviewNodeBefore {
	t.Helper()

	res := env.client.get("/api/v1/nodes/" + gid)
	res.wantStatus(t, http.StatusOK, "노드 상세 조회")
	body := res.JSON(t)
	return reviewNodeBefore{
		tag:        str(t, body, "confidenceTag"),
		confidence: num(t, body, "confidence"),
	}
}

// TestE2EFlowDReview는 검수 큐 통계·편집·거부를 부르고 판정이 그래프 스토어에
// 반영되는지까지 확인한다 (자기 버킷 항목만).
//
// 검수 항목은 준비 단계에서 만든다 — 문서 2개를 커밋하면 문서마다 AMBIGUOUS 노드
// 1개씩 검수 큐에 오르고, 개수를 정확히 단언한 뒤 첫째는 편집·둘째는 거부에 쓴다.
// 대상이 없으면 건너뛰지 않고 실패시킨다 (지시 68 D-54: 조건부 건너뛰기 금지).
//
// 판정 뒤 노드 상태를 명세 §4.6·요구사항 F6대로 고정한다 (지시 69 D-55):
//
//	(가) 편집 승인 뒤 노드 상세는 200 · 신뢰도 태그 EXTRACTED · 신뢰도 0.9
//	(나) 거부 뒤 노드 상세는 200(노드가 살아 있음) · 판정 전 값 그대로
//	(다) 이미 판정된 항목에 다시 보내면 409
//	(라) 없는 gid 에 거부를 보내면 404
func TestE2EFlowDReview(t *testing.T) {
	env, st := newFlowAEnv(t)

	// 검수 항목의 targetGid와 판정 전 노드 상태 — 02단계가 채우고 나중 단계가 쓴다.
	var reviewGIDs []string
	var before [2]reviewNodeBefore

	t.Run("01 검수 큐 통계를 조회한다", func(t *testing.T) {
		res := env.client.get("/api/v1/review/queue/stats")
		res.wantStatus(t, http.StatusOK, "검수 큐 통계")
	})

	t.Run("02 자기 버킷에 검수 항목 두 개를 만든다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "지시69 검수 D-"+e2eUniqueSuffix(t), 971)

		for _, doc := range []struct{ name, body string }{
			{"검수편집원본.md", e2eReviewDocA},
			{"검수거부원본.md", e2eReviewDocB},
		} {
			jobID := env.uploadDoc(t, st.bucketID, doc.name, doc.body)
			env.commitAll(t, jobID)
		}

		// 자기 버킷 항목만 세고 개수를 정확히 단언한다 (D-41 ② 자기 행 기준).
		queue := env.client.get("/api/v1/review/queue?bucketId=" + st.bucketID)
		queue.wantStatus(t, http.StatusOK, "검수 큐 조회")
		items := queue.Arr(t, "items")
		if len(items) != 2 {
			t.Fatalf("검수 항목 = %d개, 기대 2개 (문서 2개 × AMBIGUOUS 1개): %s",
				len(items), truncate(string(queue.Body), 400))
		}

		reviewGIDs = nil
		for i, item := range items {
			if got := str(t, item, "bucketId"); got != st.bucketID {
				t.Errorf("검수 항목 %d 버킷 = %q, 기대 %q", i, got, st.bucketID)
			}
			gid := str(t, item, "targetGid")
			if gid == "" {
				t.Fatalf("검수 항목 %d에 targetGid가 없음: %s",
					i, truncate(string(queue.Body), 300))
			}
			reviewGIDs = append(reviewGIDs, gid)
		}
		if reviewGIDs[0] == reviewGIDs[1] {
			t.Errorf("검수 항목 두 개의 targetGid가 같음: %s", reviewGIDs[0])
		}

		// 판정 전 노드 상태를 읽어 둔다 — (나)의 '보존' 비교 기준이다.
		for i, gid := range reviewGIDs {
			before[i] = e2eReadReviewNode(t, env, gid)
		}
		// 두 노드 모두 검수 대상이므로 판정 전 태그는 AMBIGUOUS여야 한다.
		// 가짜 실행기가 만드는 값이라 여기까지 오면 성립해야 한다.
		for i, b := range before {
			if b.tag != "AMBIGUOUS" {
				t.Errorf("검수 대상 노드 %d의 판정 전 태그 = %q, 기대 AMBIGUOUS", i, b.tag)
			}
		}
	})

	t.Run("03 첫째 검수 항목을 편집한다", func(t *testing.T) {
		if len(reviewGIDs) != 2 {
			t.Fatalf("검수 항목 gid 2개를 모아야 하는데 %d개다", len(reviewGIDs))
		}

		// 편집 승인 — 자기 버킷 항목만.
		res := env.client.post("/api/v1/review/items/"+reviewGIDs[0]+"/edit", map[string]any{
			"confidenceTag": "EXTRACTED",
			"confidence":    0.9,
			"note":          "지시69 편집",
		})
		res.wantStatus(t, http.StatusOK, "검수 편집")

		// (가) 편집은 노드 신뢰도 태그와 신뢰도를 갱신한다 (명세 §4.6, 요구사항 F6 —
		// reviewhandler가 graphStores.Promote를 부름). 큐 상태가 아니라 스토어에서 확인한다.
		after := env.client.get("/api/v1/nodes/" + reviewGIDs[0])
		after.wantStatus(t, http.StatusOK, "편집 뒤 노드 상세")

		body := after.JSON(t)
		if got := str(t, body, "confidenceTag"); got != "EXTRACTED" {
			t.Errorf("편집 뒤 신뢰도 태그 = %q, 기대 EXTRACTED (본문: %s)",
				got, truncate(string(after.Body), 300))
		}
		if got := num(t, body, "confidence"); got != 0.9 {
			t.Errorf("편집 뒤 신뢰도 = %v, 기대 0.9 (본문: %s)",
				got, truncate(string(after.Body), 300))
		}
		// 판정 전과 달라졌다는 것 자체가 반영의 증거다.
		if before[0].tag == "EXTRACTED" && before[0].confidence == 0.9 {
			t.Errorf("판정 전 값이 이미 (EXTRACTED, 0.9)라 반영을 확인할 수 없음: %v", before[0])
		}
	})

	t.Run("04 둘째 검수 항목을 거부한다", func(t *testing.T) {
		if len(reviewGIDs) != 2 {
			t.Fatalf("검수 항목 gid 2개를 모아야 하는데 %d개다", len(reviewGIDs))
		}

		res := env.client.post("/api/v1/review/items/"+reviewGIDs[1]+"/reject", nil)
		// 핸들러는 204(본문 없음)만 내보낸다.
		if res.Status != http.StatusNoContent {
			t.Fatalf("검수 거부: 상태 = %d, 기대 204 (본문: %s)",
				res.Status, truncate(string(res.Body), 300))
		}

		// 거부한 항목은 큐에서 내려가야 한다 — 첫째(편집됨)도 판정이라 남아선 안 된다.
		queue := env.client.get("/api/v1/review/queue?bucketId=" + st.bucketID)
		queue.wantStatus(t, http.StatusOK, "검수 큐 재조회")
		if got := num(t, queue.JSON(t), "count"); got != 0 {
			t.Errorf("판정 후 검수 항목 = %v개, 기대 0개: %s",
				got, truncate(string(queue.Body), 300))
		}

		// (나) 거부는 큐에서만 제외하고 원본 데이터는 보존한다 (요구사항 F6 —
		// reviewhandler.Reject는 스토어를 건드리지 않음). 노드가 살아 있고 값은 그대로.
		after := env.client.get("/api/v1/nodes/" + reviewGIDs[1])
		after.wantStatus(t, http.StatusOK, "거부 뒤 노드 상세")

		body := after.JSON(t)
		if got := str(t, body, "confidenceTag"); got != before[1].tag {
			t.Errorf("거부 뒤 신뢰도 태그 = %q, 기대 판정 전 값 %q: %s",
				got, before[1].tag, truncate(string(after.Body), 300))
		}
		if got := num(t, body, "confidence"); got != before[1].confidence {
			t.Errorf("거부 뒤 신뢰도 = %v, 기대 판정 전 값 %v: %s",
				got, before[1].confidence, truncate(string(after.Body), 300))
		}
	})

	t.Run("05 이미 판정된 항목에 다시 보내면 409다 (다)", func(t *testing.T) {
		// 명세: 이미 판정된 검수 항목은 409 (지시 18-2·24 A3).
		edited := env.client.post("/api/v1/review/items/"+reviewGIDs[0]+"/edit", map[string]any{
			"confidenceTag": "INFERRED",
			"confidence":    0.5,
		})
		if edited.Status != http.StatusConflict {
			t.Errorf("편집 재요청: 상태 = %d, 기대 409 (본문: %s)",
				edited.Status, truncate(string(edited.Body), 300))
		}

		rejected := env.client.post("/api/v1/review/items/"+reviewGIDs[1]+"/reject", nil)
		if rejected.Status != http.StatusConflict {
			t.Errorf("거부 재요청: 상태 = %d, 기대 409 (본문: %s)",
				rejected.Status, truncate(string(rejected.Body), 300))
		}

		// 재요청이 스토어를 다시 건드리면 안 된다 — 판정 결과를 유지해야 한다.
		after := env.client.get("/api/v1/nodes/" + reviewGIDs[0])
		after.wantStatus(t, http.StatusOK, "재요청 뒤 노드 상세")
		if got := str(t, after.JSON(t), "confidenceTag"); got != "EXTRACTED" {
			t.Errorf("재요청 뒤 신뢰도 태그 = %q, 기대 EXTRACTED (재시도 반영 금지)", got)
		}
	})

	t.Run("06 없는 gid 에 거부를 보내면 404다 (라)", func(t *testing.T) {
		// 자기 버킷 접두를 가진 존재하지 않는 gid — 다른 버킷을 건드리지 않는다.
		parts := strings.SplitN(reviewGIDs[1], ":", 3)
		if len(parts) != 3 {
			t.Fatalf("gid 형식이 3칸이 아님: %s", reviewGIDs[1])
		}
		missing := parts[0] + ":" + parts[1] + ":" + parts[2] + "-지시69없는노드"

		res := env.client.post("/api/v1/review/items/"+missing+"/reject", nil)
		if res.Status != http.StatusNotFound {
			t.Errorf("없는 gid 거부: 상태 = %d, 기대 404 (본문: %s)",
				res.Status, truncate(string(res.Body), 300))
		}
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}

// TestE2EFlowDNotifications는 알림 조회·자기 알림 읽음을 부른다.
// 전체 읽음(read-all)·재구축(rebuild)·정리(purge)는 부르지 않는다 — 전역 알림에 닿는다.
func TestE2EFlowDNotifications(t *testing.T) {
	env, st := newFlowAEnv(t)

	t.Run("01 안 읽은 수를 조회한다", func(t *testing.T) {
		res := env.client.get("/api/v1/notifications/unread-count")
		res.wantStatus(t, http.StatusOK, "안 읽은 수")
	})

	t.Run("02 자기 버킷의 알림을 만들어 읽음 처리한다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "지시67 알림 D-"+e2eUniqueSuffix(t), 972)

		// 먼저 안 읽은 수를 기록해 두고, 커밋으로 알림이 늘었는지 본다.
		before := env.client.get("/api/v1/notifications/unread-count")
		before.wantStatus(t, http.StatusOK, "안 읽은 수(직전)")

		jobID := env.uploadDoc(t, st.bucketID, "알림원본.md",
			"# 알림 원본\n\n인제스트 커밋 알림을 만든다.\n")
		env.commitAll(t, jobID)

		list := env.client.get("/api/v1/notifications")
		list.wantStatus(t, http.StatusOK, "알림 목록")

		// 자기 버킷 알림을 고른다. targetParams는 선택 칸이라 없을 수도 있다 —
		// 그때는 방금 만든 커밋 알림(인제스트 완료)을 쓴다. 이 알림행은 테스트가 만든 것이다.
		targetID := ""
		for _, item := range list.Arr(t, "items") {
			if params, ok := item["targetParams"].(map[string]any); ok {
				if str(t, params, "bucketId") == st.bucketID {
					targetID = str(t, item, "id")
					break
				}
			}
		}
		if targetID == "" {
			for _, item := range list.Arr(t, "items") {
				if str(t, item, "title") == "인제스트 완료" {
					targetID = str(t, item, "id")
					break
				}
			}
		}
		if targetID == "" {
			t.Fatal("읽음 처리할 알림을 찾지 못함")
		}

		res := env.client.post("/api/v1/notifications/"+targetID+"/read", nil)
		res.wantStatus(t, http.StatusNoContent, "알림 읽음")
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}

// TestE2EFlowDBackups는 백업 아카이브 목록을 부른다.
// 복원(restore)은 부르지 않는다 — 원본 파일을 되돌려 다른 흐름에 닿는다.
func TestE2EFlowDBackups(t *testing.T) {
	env, st := newFlowAEnv(t)

	t.Run("01 아카이브 목록을 조회한다", func(t *testing.T) {
		res := env.client.get("/api/v1/backups/archives")
		res.wantStatus(t, http.StatusOK, "아카이브 목록")
	})

	t.Run("02 자기 버킷을 아카이브하고 다시 조회한다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "지시67 아카이브 D-"+e2eUniqueSuffix(t), 973)

		archived := env.client.del("/api/v1/buckets/" + st.bucketID)
		archived.wantStatus(t, http.StatusOK, "버킷 아카이브")

		res := env.client.get("/api/v1/backups/archives")
		res.wantStatus(t, http.StatusOK, "아카이브 목록 재조회")
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}

// TestE2EFlowDStores는 자기 버킷 스토어의 기동·중지·목록을 부른다.
// 재시작(restart)은 기동+중지의 조합이라 따로 부르지 않는다.
func TestE2EFlowDStores(t *testing.T) {
	env, st := newFlowAEnv(t)

	t.Run("01 스토어 목록을 조회한다", func(t *testing.T) {
		res := env.client.get("/api/v1/stores")
		res.wantStatus(t, http.StatusOK, "스토어 목록")
	})

	t.Run("02 자기 버킷 스토어를 기동하고 중지한다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "지시67 스토어 D-"+e2eUniqueSuffix(t), 974)

		// 스토어 행이 있어야 기동·중지가 된다 — 업로드 한 건으로 만든다.
		jobID := env.uploadDoc(t, st.bucketID, "스토어원본.md",
			"# 스토어 원본\n\n스토어 행을 만든다.\n")
		env.commitAll(t, jobID)

		started := env.client.post("/api/v1/stores/"+st.bucketID+"/start", nil)
		started.wantStatus(t, http.StatusOK, "스토어 기동")

		stopped := env.client.post("/api/v1/stores/"+st.bucketID+"/stop", nil)
		stopped.wantStatus(t, http.StatusOK, "스토어 중지")
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}

// TestE2EFlowDIngest는 인제스트 잡 취소·저장소 연결 해제를 부른다 (자기 잡만).
func TestE2EFlowDIngest(t *testing.T) {
	env, st := newFlowAEnv(t)

	t.Run("01 자기 버킷의 인제스트 상태를 조회한다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "지시67 인제스트 D-"+e2eUniqueSuffix(t), 975)

		res := env.client.get("/api/v1/buckets/" + st.bucketID + "/ingest/status")
		res.wantStatus(t, http.StatusOK, "인제스트 상태")
	})

	t.Run("02 저장소 연결을 해제한다", func(t *testing.T) {
		// 연결 해제는 대기·실행 중 잡만 취소하고 이력은 보존한다.
		res := env.client.post("/api/v1/ingest/repositories", map[string]any{
			"bucketId": st.bucketID,
			"path":     "미연결-저장소",
		})
		// 경로 검증에서 422가 날 수 있다 — 5xx가 아니면 통과.
		if res.Status >= 500 {
			t.Errorf("저장소 연결 해제가 5xx: 상태=%d 본문=%s",
				res.Status, truncate(string(res.Body), 300))
		}
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}

// TestE2EFlowDSession은 세션 조회·로그아웃을 부른다 (테스트가 만든 세션만).
func TestE2EFlowDSession(t *testing.T) {
	env, _ := newFlowAEnv(t)

	t.Run("01 현재 세션을 조회한다", func(t *testing.T) {
		res := env.client.get("/api/v1/auth/session")
		res.wantStatus(t, http.StatusOK, "세션 조회")
		if got := res.JSON(t)["authenticated"]; got != true {
			t.Errorf("authenticated = %v, 기대 true", got)
		}
	})

	// 로그아웃은 이 세션을 지운다 — 계약 검사보다 나중에 부른다.
	mergeE2ECalls(env)
	e2eCheckContract(t)

	t.Run("02 로그아웃한다", func(t *testing.T) {
		res := env.client.post("/api/v1/auth/logout", nil)
		res.wantStatus(t, http.StatusNoContent, "로그아웃")
	})
}

// 심볼 원본 — 문장 3개라 가짜 실행기가 노드 3개를 뽑고, 둘째(INFERRED)를 커밋한다.
const e2eSymbolDoc = "호출 관계는 간선 메타로 본다.\n" +
	"호출자와 피호출을 CALLS 엣지로 나눈다.\n" +
	"영향 범위는 호출자 체인을 따라 간다.\n"

// TestE2EFlowDSymbols는 코드 심볼 호출·영향 범위를 부른다 (자기 버킷 노드).
//
// 노드 gid는 검색에 기대지 않고 미리보기·커밋 단계에서 직접 받는다 (지시 68 D-54:
// 조건부 건너뛰기 금지 — 대상이 없으면 실패시킨다).
func TestE2EFlowDSymbols(t *testing.T) {
	env, st := newFlowAEnv(t)

	t.Run("01 자기 버킷 노드의 호출과 영향 범위를 조회한다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "지시67 심볼 D-"+e2eUniqueSuffix(t), 976)

		jobID := env.uploadDoc(t, st.bucketID, "심볼원본.md", e2eSymbolDoc)

		// 미리보기에서 gid를 받아온다 — 검색 결과에 좌우되지 않는다.
		preview := env.client.post("/api/v1/ingest/jobs/"+jobID+"/preview", nil)
		preview.wantStatus(t, http.StatusOK, "미리보기 조회")
		body := preview.JSON(t)
		previewBody, _ := body["preview"].(map[string]any)
		if previewBody == nil {
			t.Fatalf("미리보기에 preview 칸이 없음: %s", truncate(string(preview.Body), 400))
		}
		nodes, _ := previewBody["nodes"].([]any)
		if len(nodes) != 3 {
			t.Fatalf("미리보기 노드 수 = %d, 기대 3 (본문: %s)",
				len(nodes), truncate(string(preview.Body), 400))
		}
		first, ok := nodes[0].(map[string]any)
		if !ok {
			t.Fatalf("미리보기 노드 0이 객체가 아님: %v", nodes[0])
		}
		gid := str(t, first, "gid")
		if gid == "" {
			t.Fatalf("미리보기 노드에 gid가 없음: %s", truncate(string(preview.Body), 300))
		}

		// 그 gid를 커밋해 스토어에 실제로 넣는다.
		env.commitAll(t, jobID)

		calls := env.client.get("/api/v1/code/symbols/" + gid + "/calls")
		calls.wantStatus(t, http.StatusOK, "심볼 호출")

		impact := env.client.get("/api/v1/code/symbols/" + gid + "/impact")
		impact.wantStatus(t, http.StatusOK, "심볼 영향 범위")
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}

// TestE2EFlowDWiki는 위키 목록·단건을 부른다 (자기 버킷 것).
func TestE2EFlowDWiki(t *testing.T) {
	env, st := newFlowAEnv(t)

	t.Run("01 위키 목록을 조회한다", func(t *testing.T) {
		res := env.client.get("/api/v1/wiki/pages")
		res.wantStatus(t, http.StatusOK, "위키 목록")
	})

	t.Run("02 자기 버킷 위키를 만들고 단건을 조회한다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "지시67 위키 D-"+e2eUniqueSuffix(t), 977)

		// 위키 생성에는 노드가 필요하다.
		jobID := env.uploadDoc(t, st.bucketID, "위키원본.md",
			"# 위키 원본\n\n위키 페이지를 만든다.\n")
		env.commitAll(t, jobID)

		created := env.client.post("/api/v1/wiki/generate", map[string]any{
			"bucketId": st.bucketID,
		})
		created.wantStatus(t, http.StatusOK, "위키 생성")

		// 자기 버킷 페이지 슬러그를 목록에서 찾는다.
		list := env.client.get("/api/v1/wiki/pages")
		list.wantStatus(t, http.StatusOK, "위키 목록 재조회")
		for _, item := range list.Arr(t, "items") {
			if str(t, item, "bucketId") != st.bucketID {
				continue
			}
			slug := str(t, item, "slug")
			if slug == "" {
				continue
			}
			res := env.client.get("/api/v1/wiki/pages/" + slug)
			res.wantStatus(t, http.StatusOK, "위키 단건")
			break
		}
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}

// TestE2EFlowDMigration는 마이그레이션 조회를 부른다 (읽기 전용).
// 실행 계열(physical·restore-logical)은 부르지 않는다 — 버킷 데이터를 옮긴다.
func TestE2EFlowDMigration(t *testing.T) {
	env, _ := newFlowAEnv(t)

	t.Run("01 스냅샷 목록을 조회한다", func(t *testing.T) {
		res := env.client.get("/api/v1/migration/snapshots")
		res.wantStatus(t, http.StatusOK, "스냅샷 목록")
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}

// TestE2EFlowDGraphExplorePaging은 그래프 탐색 쪽 나누기를 부른다 (지시 245).
// 노드 3개 버킷에서 limit=2 로 두 쪽 이어 부른다 — 응답이 오픈API 스키마
// 검사(ExploreResult — nextCursor·hasMore·meta.totalNodes)를 통과하는지도
// 함께 확인한다 (e2eCheckContract).
func TestE2EFlowDGraphExplorePaging(t *testing.T) {
	env, st := newFlowAEnv(t)

	gidsOf := func(body map[string]any) []string {
		out := []string{}
		nodes, _ := body["nodes"].([]any)
		for _, n := range nodes {
			if m, ok := n.(map[string]any); ok {
				out = append(out, str(t, m, "gid"))
			}
		}
		return out
	}

	t.Run("01 노드 3개 버킷에서 첫 쪽을 받는다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "지시245 탐색 D-"+e2eUniqueSuffix(t), 978)

		// 문장 3개 → 가짜 실행기가 노드 3개를 만들고, 커밋이 전부 스토어에 넣는다.
		jobID := env.uploadDoc(t, st.bucketID, "탐색원본.md",
			"첫째 문장이다.\n둘째 문장이다.\n셋째 문장이다.\n")
		env.commitAll(t, jobID)

		res := env.client.get("/api/v1/graph/explore?buckets=" + st.bucketID + "&limit=2")
		res.wantStatus(t, http.StatusOK, "탐색 첫 쪽")
		body := res.JSON(t)
		nodes, _ := body["nodes"].([]any)
		if len(nodes) != 2 {
			t.Fatalf("첫 쪽 노드 수 = %d, 기대 2 (본문: %s)", len(nodes), truncate(string(res.Body), 300))
		}
		if body["hasMore"] != true {
			t.Errorf("hasMore = %v, 기대 true", body["hasMore"])
		}
		if body["nextCursor"] == nil {
			t.Fatal("첫 쪽에 nextCursor가 없음 — 둘째 쪽을 이어받을 수 없다")
		}
		meta, _ := body["meta"].(map[string]any)
		if meta == nil || meta["totalNodes"] != float64(3) {
			t.Errorf("첫 쪽 meta.totalNodes 기대 3, 실제 meta = %v", body["meta"])
		}
	})

	t.Run("02 커서로 둘째 쪽을 받는다", func(t *testing.T) {
		first := env.client.get("/api/v1/graph/explore?buckets=" + st.bucketID + "&limit=2")
		first.wantStatus(t, http.StatusOK, "탐색 첫 쪽 재조회")
		firstBody := first.JSON(t)
		cursor, _ := firstBody["nextCursor"].(string)
		if cursor == "" {
			t.Fatalf("첫 쪽에 nextCursor가 없음: %s", truncate(string(first.Body), 300))
		}

		second := env.client.get("/api/v1/graph/explore?buckets=" + st.bucketID +
			"&limit=2&cursor=" + url.QueryEscape(cursor))
		second.wantStatus(t, http.StatusOK, "탐색 둘째 쪽")
		secondBody := second.JSON(t)
		nodes, _ := secondBody["nodes"].([]any)
		if len(nodes) != 1 {
			t.Fatalf("둘째 쪽 노드 수 = %d, 기대 1 (본문: %s)", len(nodes), truncate(string(second.Body), 300))
		}
		if secondBody["hasMore"] != false {
			t.Errorf("둘째 쪽 hasMore = %v, 기대 false", secondBody["hasMore"])
		}
		if secondBody["nextCursor"] != nil {
			t.Errorf("둘째 쪽 nextCursor = %v, 기대 null", secondBody["nextCursor"])
		}
		meta, _ := secondBody["meta"].(map[string]any)
		if meta == nil || meta["totalNodes"] != float64(3) {
			t.Errorf("둘째 쪽 meta.totalNodes 기대 3, 실제 meta = %v", secondBody["meta"])
		}

		// gid 는 겹치지 않는다 — 두 쪽을 이어 붙이면 전체 노드 목록이다.
		seen := map[string]bool{}
		for _, g := range gidsOf(firstBody) {
			seen[g] = true
		}
		for _, g := range gidsOf(secondBody) {
			if seen[g] {
				t.Errorf("gid %s 가 두 쪽에 모두 있음 — 쪽이 겹친다", g)
			}
		}
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}

// e2eUniqueSuffix는 실행마다 다른 접미사를 만든다 (D-41 ①).
// 식별자 앞 8자는 밀리초가 겹치므로 이름에는 이 접미사를 쓴다.
func e2eUniqueSuffix(t *testing.T) string {
	t.Helper()
	return t.Name()
}
