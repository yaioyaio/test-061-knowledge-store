// 흐름 C — 노트 재색인에서 커밋까지 (지시 59).
//
// 밟는 경로: 문서 인제스트(흐름 A)와 같은 조립(buildApp)인데 대상을 노트로 삼는다.
// 노트는 마크다운 원본(P1)이라 재색인 잡의 source_ref가 '{버킷 ID}/{노트 ID}.md'인
// 노트 루트 기준 상대 경로다 — 서버는 이 상대 경로를 잡에 넣고, 실행기는 노트 루트와
// 조인해 원본을 읽는다 (지시 57 D-43 (5), 지시 58 D-44, 지시 59 D-45).
//
// 두 테스트로 나눈다:
//   - C-1 TestE2EFlowCNoteReindexFake — 가짜 실행기. 미리보기까지 차오른 뒤
//     커밋·검색·본문 변경 재재색인까지 전부 단언한다. 지시 58의 결함(재색인 잡이
//     실제로 안 돌고 queued로 남음)을 잡는 테스트다.
//   - C-2 TestE2EFlowCNoteReindexWorker — 실제 워커 프로세스. 실행기가 실제로
//     불리고 워커가 서버와 같은 노트 폴더를 보는지 확인한다 (LLM 비활성에서도
//     원본을 읽는지는 워커 구현에 달림 — 읽지 않으면 메타데이터만 수집한다).
//
// 경로: 전부 임시 폴더(t.TempDir)를 넘긴다 — 실제 작업 폴더(ws-local 등)를 쓰지 않는다.
// DB: 기존 통합 테스트와 같은 접속 환경변수(DATABASE_URL)를 쓴다. 값은 읽거나 출력하지 않는다.

package main

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// 재색인 잡이 미리보기 상태가 될 때까지 기다리는 최대 시간 (흐름 B와 같게).
const flowCPreviewTimeout = 60 * time.Second

// e2eCreateNote는 노트를 만들고 정리 정경을 등록하지 않는다 — 노트는 파일이라
// 임시 폴더가 정리될 때 함께 사라지고, 버킷 정리가 폴더를 지운다 (e2eCreateBucket).
// 반환: 노트 ID.
func (e *e2eEnv) e2eCreateNote(t *testing.T, bucketID, title, body string) string {
	t.Helper()

	res := e.client.post("/api/v1/notes", map[string]any{
		"bucketId": bucketID,
		"title":    title,
		"body":     body,
	})
	res.wantStatus(t, http.StatusCreated, "노트 생성")

	noteID := str(t, res.JSON(t), "id")
	if noteID == "" {
		t.Fatalf("노트 생성 응답에 id가 없음: %s", truncate(string(res.Body), 300))
	}
	return noteID
}

// e2eReindexNote는 노트 재색인 잡을 만들고 202·jobId를 확인한다 (지시 59 D-45).
func (e *e2eEnv) e2eReindexNote(t *testing.T, noteID string) string {
	t.Helper()

	res := e.client.post("/api/v1/notes/"+noteID+"/reindex", nil)
	res.wantStatus(t, http.StatusAccepted, "노트 재색인")

	e2eWantStr(t, res.JSON(t), "noteId", noteID, "재색인 응답 노트 ID")
	jobID := str(t, res.JSON(t), "jobId")
	if jobID == "" {
		t.Fatal("재색인 응답에 jobId가 없음")
	}
	return jobID
}

// e2eWaitPreviewReady는 재색인 잡이 미리보기 상태가 될 때까지 기다린다.
// 실패하면 마지막 상태를 싣는다 — 지시 58의 결함(잡이 queued로 남음)이 여기서 잡힌다.
func (e *e2eEnv) e2eWaitPreviewReady(t *testing.T, jobID string) {
	t.Helper()

	ready := waitFor(t, flowCPreviewTimeout, func() bool {
		r := e.client.get("/api/v1/ingest/jobs/" + jobID)
		if r.Status != http.StatusOK {
			return false
		}
		switch str(t, r.JSON(t), "state") {
		case "preview_ready", "committed":
			return true
		case "failed", "cancelled":
			return true // 실패·취소도 끝 상태 — 호출자가 단언한다
		}
		return false
	})
	if !ready {
		job := e.client.get("/api/v1/ingest/jobs/" + jobID)
		state := "(조회 실패)"
		if job.Status == http.StatusOK {
			state = str(t, job.JSON(t), "state")
		}
		t.Fatalf("재색인 잡이 %v 안에 끝 상태에 못 탐 (마지막 상태: %s, 본문: %s)",
			flowCPreviewTimeout, state, truncate(string(job.Body), 400))
	}
}

// ── C-1 가짜 실행기 ────────────────────────────────────────────────────────

// TestE2EFlowCNoteReindexFake는 노트 재색인 전체 흐름을 가짜 실행기로 밟는다.
//
// 지시 58 결함 재현 지점: D-45 이전에는 재색인이 잡 행만 넣고 실행기를 부르지
// 않아 02단계(미리보기 대기)에서 60초 만에 '마지막 상태: queued'로 실패했다.
func TestE2EFlowCNoteReindexFake(t *testing.T) {
	// 가짜 실행기를 조립에 넣는다 — 업로드 루트·노트 루트는 조립 뒤에 알게 된다.
	runner := &deferredPreviewRunner{}
	env := newE2EEnv(t, runner)
	runner.env = env

	bucketID := env.e2eCreateBucket(t, "흐름C 재색인 버킷", 930)

	// 본문에 문장을 여러 개 둔다 — buildPreviewNodes가 둘째 문장부터 발췌를 싣고
	// 라벨을 파일명(노트 ID)에서 따므로, 버킷마다 다른 검색어로 자기 노드를 집는다.
	noteBody := "재색인 결정 문서다. 스토어 분할 규칙을 기록한다. 인제스트 상태 문장이다."
	noteID := env.e2eCreateNote(t, bucketID, "재색인 노트", noteBody)

	var jobID string
	var previewGIDs []string

	t.Run("01 버킷과 노트가 만들어진다", func(t *testing.T) {
		if bucketID == "" || noteID == "" {
			t.Fatal("버킷·노트 ID를 못 모음")
		}
	})

	t.Run("02 재색인이 202와 jobId를 주고 워커가 돌아 미리보기가 준비된다", func(t *testing.T) {
		jobID = env.e2eReindexNote(t, noteID)
		// 지시 58 결함 재현 지점 — 실행기가 안 불리면 여기서 queued로 멈춘다.
		env.e2eWaitPreviewReady(t, jobID)
	})

	t.Run("03 미리보기에 노드가 있다", func(t *testing.T) {
		res := env.client.post("/api/v1/ingest/jobs/"+jobID+"/preview", nil)
		res.wantStatus(t, http.StatusOK, "미리보기 조회")

		preview, _ := res.JSON(t)["preview"].(map[string]any)
		if preview == nil {
			t.Fatalf("미리보기 칸이 없음: %s", truncate(string(res.Body), 400))
		}
		nodes, _ := preview["nodes"].([]any)
		if len(nodes) != 3 {
			t.Fatalf("미리보기 노드 수 = %d, 기대 3 (본문: %s)", len(nodes), truncate(string(res.Body), 400))
		}
		for _, raw := range nodes {
			m, _ := raw.(map[string]any)
			previewGIDs = append(previewGIDs, str(t, m, "gid"))
		}
	})

	t.Run("04 커밋하면 그래프에 들어간다", func(t *testing.T) {
		env.commitAll(t, jobID)

		job := env.client.get("/api/v1/ingest/jobs/" + jobID)
		job.wantStatus(t, http.StatusOK, "커밋 후 잡 조회")
		e2eWantStr(t, job.JSON(t), "state", "committed", "커밋 후 상태")

		stats := env.client.get("/api/v1/buckets/" + bucketID + "/stats")
		stats.wantStatus(t, http.StatusOK, "커밋 후 통계")
		g, _ := stats.JSON(t)["graph"].(map[string]any)
		if g == nil {
			t.Fatalf("통계에 graph 칸이 없음: %s", truncate(string(stats.Body), 300))
		}
		if got := num(t, g, "nodeCount"); got != 3 {
			t.Errorf("커밋 후 통계 노드 수 = %v, 기대 3", got)
		}
	})

	t.Run("05 검색에 이 버킷 노드가 나온다", func(t *testing.T) {
		// 라벨은 노트 ID(파일명)에서 따온다 — 노트 ID로 검색한다.
		res := env.client.get("/api/v1/search?q=" + noteID + "&confidence=all&limit=200")
		res.wantStatus(t, http.StatusOK, "커밋 후 검색")

		mine := filterByBucket(res.Arr(t, "items"), bucketID)
		if len(mine) != 3 {
			t.Fatalf("검색에 이 버킷 노드 = %d개, 기대 3개 (본문: %s)",
				len(mine), truncate(string(res.Body), 400))
		}
	})

	t.Run("06 본문을 바꾸지 않고 다시 재색인·커밋해도 노드 수가 정확히 그대로다", func(t *testing.T) {
		// 지시 60 D-46: 결정적 gid — 같은 노트의 같은 추출 결과는 같은 gid를
		// 만든다. 재색인·재커밋해도 통계 노드 수는 정확히 3개여야 한다
		// (지시 43 D-35: MERGE 멱등 + 결정적 gid).
		jobID2 := env.e2eReindexNote(t, noteID)
		env.e2eWaitPreviewReady(t, jobID2)
		env.commitAll(t, jobID2)

		stats := env.client.get("/api/v1/buckets/" + bucketID + "/stats")
		stats.wantStatus(t, http.StatusOK, "재인덱스 후 통계")
		g, _ := stats.JSON(t)["graph"].(map[string]any)
		if g == nil {
			t.Fatalf("통계에 graph 칸이 없음: %s", truncate(string(stats.Body), 300))
		}
		if got := num(t, g, "nodeCount"); got != 3 {
			t.Errorf("재인덱스 후 통계 노드 수 = %v, 기대 정확히 3 (결정적 gid이면 중복 없음)", got)
		}
	})

	t.Run("07 본문에 개념 하나를 더해 재색인·커밋하면 노드 수가 정확히 4개가 된다", func(t *testing.T) {
		// 본문을 PUT으로 바꾼다 (지시 57 D-43 (3) — 저장은 본문을 그대로 쓴다).
		// 새 문장을 두 번째 자리에 넣는다 — 가짜 실행기의 발췌는 둘째 문장부터
		// 셋째 문장이므로, 새 문장이 발췌 자리에 들어오고 예전 셋째 문장은
		// 발췌에서 밀려난다. 새 문장의 gid는 신규, 앞의 두 문장 gid는 그대로라
		// MERGE로 중복이 없고, 밀려난 문장의 옛 노드는 스토어에 남는다
		// (원본에서 사라진 개념의 노드는 재색인해도 지워지지 않음 — 알려진 한계 L11).
		// 결과: 기존 3개 + 신규 1개 = 정확히 4개.
		newBody := "# 재색인 노트\\n재색인 결정 문서다. 새 개념 문장을 더한다. 스토어 분할 규칙을 기록한다. 인제스트 상태 문장이다."
		put := env.client.postBody(http.MethodPut, "/api/v1/notes/"+noteID,
			`{"body":"`+newBody+`"}`)
		put.wantStatus(t, http.StatusOK, "노트 본문 저장")

		jobID3 := env.e2eReindexNote(t, noteID)
		env.e2eWaitPreviewReady(t, jobID3)

		preview := env.client.post("/api/v1/ingest/jobs/"+jobID3+"/preview", nil)
		preview.wantStatus(t, http.StatusOK, "세 번째 미리보기 조회")
		nodes, _ := preview.JSON(t)["preview"].(map[string]any)["nodes"].([]any)
		if len(nodes) != 3 {
			t.Fatalf("세 번째 미리보기 노드 수 = %d, 기대 3 (본문: %s)",
				len(nodes), truncate(string(preview.Body), 400))
		}

		env.commitAll(t, jobID3)

		stats := env.client.get("/api/v1/buckets/" + bucketID + "/stats")
		stats.wantStatus(t, http.StatusOK, "본문 추가 후 통계")
		g, _ := stats.JSON(t)["graph"].(map[string]any)
		if g == nil {
			t.Fatalf("통계에 graph 칸이 없음: %s", truncate(string(stats.Body), 300))
		}
		if got := num(t, g, "nodeCount"); got != 4 {
			t.Errorf("본문 추가 후 통계 노드 수 = %v, 기대 정확히 4 (신규 1개 + 기존 3개)", got)
		}
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}

// ── C-2 실제 워커 ──────────────────────────────────────────────────────────

// TestE2EFlowCNoteReindexWorker는 노트 재색인을 실제 워커 프로세스로 밟는다.
//
// 확인 목표 2가지:
//  1. 실행기가 실제로 불린다 — 잡이 queued를 벗어나 끝 상태에 이른다 (지시 59 D-45).
//  2. 워커가 서버와 같은 노트 폴더를 본다 — 지시 58 D-44(NOTES_ROOT 주입)의
//     종단 검증. 워커가 원본을 못 찾으면 잡이 failed로 끝난다.
//
// LLM은 설정 테이블에서 읽는다 (시드 기본 'none' — 비활성). 설정 테이블은
// 건드리지 않는다(공유 자원). 비활성에서 워커가 원본을 읽는지는 워커 구현에
// 달렸다 — 읽지 않으면 메타데이터만 수집하고 잡은 성공한다 (지시 59 Z3).
// 실제 워커는 설정이 '비활성'일 때만 돌린다: 설정이 활성(예: ollama + 엔드포인트)
// 이면 워커가 실제 LLM HTTP 호출을 하게 되어 — 이 테스트 환경의 금지 사항
// (실제 LLM·네트워크 호출 금지)에 어긋난다. 공유 테이블을 바꿀 수 없으므로
// 활성 상태에서는 사유를 싣고 건너뛴다. 폴더 일치는 buildEnv 단위 테스트와
// 워커 pytest(지시 58 Y2)가 담당한다.
func e2eLLMDisabled(t *testing.T, pool *pgxpool.Pool) bool {
	t.Helper()

	var provider, endpoint string
	err := pool.QueryRow(context.Background(),
		"SELECT value ->> 0 FROM setting WHERE key = 'llmBackendProvider'").Scan(&provider)
	if err != nil {
		provider = "none"
	}
	_ = pool.QueryRow(context.Background(),
		"SELECT value ->> 0 FROM setting WHERE key = 'llmBackendEndpoint'").Scan(&endpoint)

	if provider != "none" && endpoint != "" {
		return false
	}
	return true
}

func TestE2EFlowCNoteReindexWorker(t *testing.T) {
	pythonBin, workerDir := e2eWorkerEnv(t)

	// 워커는 DATABASE_URL 환경변수를 직접 읽는다 — 값은 읽거나 출력하지 않는다.
	t.Setenv("DATABASE_URL", testDatabaseURL)

	// 실행기에 노트 루트를 주입한다 — 조립이 실제로 하는 것과 같은 경로다.
	// e2eAssembleWithWorker는 paths를 안에서 만들고 반환하므로, HERE에서는
	// 조립에 준 실행기에 주입하지 않고 환경변수 경로로 검증한다 (지시 58 D-44의
	// 종단 검증 — 서버가 NOTES_ROOT를 워커에 넘기는 경로와 같다).
	env := e2eAssembleWithWorker(t, pythonBin, workerDir)

	if !e2eLLMDisabled(t, env.pool) {
		t.Skip("LLM 백엔드가 활성 설정이라 건너뛴다 — 실제 워커는 설정된 백엔드로" +
			" 실제 HTTP 호출을 하지만 이 테스트 환경에서는 실제 LLM·네트워크 호출이" +
			" 금지되고 공유 설정 테이블을 바꿀 수 없다." +
			" 노트 루트 일치는 지시 58 Y2(buildEnv 단위 테스트·워커 pytest)가 담당한다.")
	}

	bucketID := env.e2eCreateBucket(t, "흐름C 워커 버킷", 931)
	noteID := env.e2eCreateNote(t, bucketID, "워커 재색인 노트",
		"워커 재색인 문서다. 실제 프로세스가 원본을 읽는다.")

	var jobID string

	t.Run("01 재색인이 202와 jobId를 준다", func(t *testing.T) {
		jobID = env.e2eReindexNote(t, noteID)
	})

	t.Run("02 잡이 queued를 벗어나 끝 상태에 이른다", func(t *testing.T) {
		env.e2eWaitPreviewReady(t, jobID)

		job := env.client.get("/api/v1/ingest/jobs/" + jobID)
		job.wantStatus(t, http.StatusOK, "재색인 잡 조회")
		body := job.JSON(t)
		state := str(t, body, "state")

		if state == "failed" {
			t.Fatalf("잡이 실패함 — 실행기가 불렸지만 워커가 끝내지 못함: %s",
				truncate(string(job.Body), 400))
		}
		// 실패가 아니므로 error_detail이 비어 있어야 한다 (지시 23 A3 — 사유 기록).
		if detail, _ := body["errorDetail"].(string); detail != "" {
			t.Errorf("실패 아닌데 error_detail이 참: %s", truncate(detail, 200))
		}
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}
