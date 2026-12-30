// 흐름 A — 문서 인제스트에서 완전 삭제까지 (지시 53 T2).
//
// 밟는 경로: 실제 조립(buildApp)이 만든 라우터를 HTTP로 통과시킨다.
// 워커 자리만 가짜 실행기(mdPreviewRunner)가 선다 — 미리보기는 업로드한 .md 원본의
// 문장을 발췌로 싣는다(LLM 호출 없음). 나머지는 전부 실제 핸들러·스토어·DB.
//
// 단언 원칙 (지시 53 T4): 상태 코드만이 아니라 '다음 단계에서 읽히는 값'으로 단언한다.
// 예: 커밋 후 검색 결과의 유형·버킷·발췌, 재구축 전후의 노드 수·링크·제외.
// 실패하면 그것이 실제 결함이다 — 테스트를 느슨하게 하지 않고 서버를 고친다.

package main

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// 문서 원본 — 발췌로 쓰일 문장을 실제로 담은 마크다운.
// 문장 4개 이상이어야 노드 3개의 발췌가 서로 다른 원본 문장이 되고,
// 원문 맥락(before/after)도 원본에 있는 문장으로 확인할 수 있다.
// 제목 줄을 쓰지 않는다 — 제목은 원본 첫 줄이라 그 앞 문장이 없고,
// 발췌가 제목이 되면 원문 맥락의 before가 빈 채로 나온다.
const e2eDocMD = "이 문서는 통합 테스트의 원본이다.\n" +
	"저장소는 Relate 스토어 파일 하나당 버킷 하나를 쓴다.\n" +
	"문서는 업로드 루트 아래 잡별 폴더에 격리해 저장한다.\n" +
	"빌드 출력과 반복 문서는 배제 목록에 넣는다.\n" +
	"검수 기준이 애매한 노드는 AMBIGUOUS로 표시해 큐에 올린다.\n"

// 두 번째 버킷 원본 — 크로스 버킷 링크의 대상 노드를 만든다.
const e2eDoc2MD = "# 링크 정책 메모\n" +
	"\n" +
	"크로스 버킷 링크는 양쪽 스토어에서 노드를 확인한다.\n" +
	"링크 기록은 마크다운 파일이 원본이다.\n"

// 흐름 A 단계 사이 값을 옮기는 상태다 — 한 Test 함수 안의 t.Run이 공유한다.
// (이 테스트는 병렬로 돌리지 않는다 — t.Parallel 미사용.)
type flowAState struct {
	bucketID     string // 주 버킷
	secondID     string // 크로스 버킷 링크용 두 번째 버킷
	jobID        string // 문서 인제스트 잡
	job2ID       string // 두 번째 버킷 잡
	previewGID   []string
	committed    []string       // 적재된 비모호 노드 gid
	reviewGID    string         // 검수 큐에 오른 AMBIGUOUS 노드
	ambiguousGID string         // 검색 결과에서 본 AMBIGUOUS gid (검수 큐와 교차 확인)
	nodeGID      string         // 상세·맥락·링크에 쓰는 노드
	secondNode   string         // 두 번째 버킷에 커밋한 노드
	tagRuleID    string         // 태그 규칙
	backupID     string         // 백업 행 ID
	noteID       string         // 노트 ID (지시 57 제목·경로 확인용)
	before       map[string]any // 재구축 전 통계·링크
}

// 흐름 A 조립 — 워커 자리에 가짜 실행기를 세운다.
// 실행기는 업로드 루트를 조립 뒤에 알게 되므로 위임 구조로 잡는다.
func newFlowAEnv(t *testing.T) (*e2eEnv, *flowAState) {
	t.Helper()

	runner := &deferredPreviewRunner{}
	env := newE2EEnv(t, runner)
	runner.env = env
	return env, &flowAState{}
}

// deferredPreviewRunner는 조립 뒤에 업로드 루트를 알게 되는 가짜 실행기다.
type deferredPreviewRunner struct {
	env *e2eEnv
}

// Start는 원본을 읽고 미리보기를 써 넣는다.
func (r *deferredPreviewRunner) Start(jobID string) {
	inner := mdPreviewRunner{pool: r.env.pool, uploadsDir: r.env.paths.UploadsDir, notesDir: r.env.paths.NotesDir}
	inner.Start(jobID)
}

// uploadDoc는 문서를 업로드하고 잡 ID를 돌려준다 (가짜 실행기가 미리보기까지 채운다).
func (e *e2eEnv) uploadDoc(t *testing.T, bucketID, name, content string) string {
	t.Helper()

	res := e.client.upload("/api/v1/buckets/"+bucketID+"/ingest/documents",
		map[string]string{name: content})
	res.wantStatus(t, http.StatusAccepted, "문서 업로드")

	body := res.JSON(t)
	if got := num(t, body, "count"); got < 1 {
		t.Fatalf("업로드 잡 수 = %v, 기대 1 이상", got)
	}
	jobID := str(t, body, "jobId")
	if jobID == "" {
		t.Fatal("업로드 응답에 jobId가 없음")
	}
	return jobID
}

// commitAll은 잡을 커밋한다 (제외 없음).
func (e *e2eEnv) commitAll(t *testing.T, jobID string) {
	t.Helper()
	res := e.client.post("/api/v1/ingest/jobs/"+jobID+"/commit", nil)
	res.wantStatus(t, http.StatusNoContent, "커밋")
}

// TestE2EFlowADocument는 문서 인제스트 전체 흐름을 한 테스트의 단계로 밟는다.
// 단계 이름이 한글이라 실패 지점이 바로 보인다.
func TestE2EFlowADocument(t *testing.T) {
	env, st := newFlowAEnv(t)

	t.Run("01 버킷을 생성하면 목록에 나타난다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "흐름A 코드 버킷", 910)

		// 다음 단계가 읽는다 — 목록에 새로 만든 버킷이 들어 있는지.
		// 목록에 쪽 나누기가 붙었다 — 한 쪽만 보면 예전 검사가 깨지므로 전부 읽는다.
		if !containsBucket(getAllItems(t, env.client, "/api/v1/buckets/"), st.bucketID) {
			t.Fatalf("버킷 목록에 생성한 버킷이 없음")
		}
	})

	t.Run("02 버킷을 만들면 스토어 행이 함께 생긴다", func(t *testing.T) {
		// 지시 23 B2 — 버킷 생성 시 스토어도 함께 생성된다.
		// 명세 §4.5: "버킷 생성 시에도 같은 함수로 스토어 행을 함께 만든다".
		// 물리 .rl 파일은 Relate가 첫 쿼리를 받을 때 생긴다(상주 프로세스 없음) —
		// 그래서 여기선 행·상태를 HTTP로 보고, 경로는 DB에서 확인한다.
		// 지시 56 W2: 응답에 스토어 경로를 싣지 않으므로 경로는 DB로 검증한다.
		wantPath := filepath.Join(env.paths.StoresDir, st.bucketID+".rl")

		res := env.client.get("/api/v1/stores/" + st.bucketID)
		res.wantStatus(t, http.StatusOK, "스토어 행 조회")
		body := res.JSON(t)
		e2eWantStr(t, body, "bucketId", st.bucketID, "스토어 행 버킷")
		e2eWantStr(t, body, "state", "stopped", "스토어 행 상태")
		// 지시 56 W2: 응답 본문 어디에도 스토어 폴더 경로가 없어야 한다.
		if strings.Contains(string(res.Body), env.paths.StoresDir) {
			t.Errorf("응답 본문에 스토어 폴더 경로가 있음: %s", truncate(string(res.Body), 200))
		}

		// 저장된 경로가 조립이 주입한 임시 루트여야 한다 — 기본 경로를 쓰면 실패.
		var gotPath string
		if err := env.pool.QueryRow(context.Background(),
			"SELECT store_path FROM bucket_store WHERE bucket_id = $1", st.bucketID).Scan(&gotPath); err != nil {
			t.Fatalf("스토어 행 조회 실패: %v", err)
		}
		if gotPath != wantPath {
			t.Errorf("스토어 경로 = %q, 기대 %q", gotPath, wantPath)
		}
	})

	t.Run("03 문서를 업로드하면 잡이 만들어진다", func(t *testing.T) {
		st.jobID = env.uploadDoc(t, st.bucketID, "게이트설계.md", e2eDocMD)

		// 다음 단계가 읽는다 — 잡 조회가 그 잡을 돌려주는지.
		job := env.client.get("/api/v1/ingest/jobs/" + st.jobID)
		job.wantStatus(t, http.StatusOK, "잡 조회")
		body := job.JSON(t)
		e2eWantStr(t, body, "id", st.jobID, "잡 조회 id")
		e2eWantStr(t, body, "bucketId", st.bucketID, "잡 조회 버킷")
		e2eWantStr(t, body, "kind", "document", "잡 조회 종류")
	})

	t.Run("04 가짜 워커가 미리보기를 준비한다", func(t *testing.T) {
		// 실행기는 업로드 직후 이미 불렸다 — 상태가 바뀌었는지 확인한다.
		job := env.client.get("/api/v1/ingest/jobs/" + st.jobID)
		job.wantStatus(t, http.StatusOK, "미리보기 준비 확인")
		e2eWantStr(t, job.JSON(t), "state", "preview_ready", "잡 상태")
	})

	t.Run("05 미리보기에 노드 3개가 유형·발췌와 함께 있다", func(t *testing.T) {
		res := env.client.post("/api/v1/ingest/jobs/"+st.jobID+"/preview", nil)
		res.wantStatus(t, http.StatusOK, "미리보기 조회")

		body := res.JSON(t)
		e2eWantStr(t, body, "state", "preview_ready", "미리보기 상태")

		preview, _ := body["preview"].(map[string]any)
		if preview == nil {
			t.Fatalf("미리보기에 preview 칸이 없음: %s", truncate(string(res.Body), 400))
		}
		nodes, _ := preview["nodes"].([]any)
		if len(nodes) != 3 {
			t.Fatalf("미리보기 노드 수 = %d, 기대 3 (본문: %s)", len(nodes), truncate(string(res.Body), 400))
		}

		seenTags := map[string]bool{}
		for i, raw := range nodes {
			n, ok := raw.(map[string]any)
			if !ok {
				t.Fatalf("미리보기 노드 %d가 객체가 아님: %v", i, raw)
			}
			typ := str(t, n, "type")
			excerpt := str(t, n, "excerpt")
			if typ == "" {
				t.Errorf("미리보기 노드 %d에 유형이 없음", i)
			}
			if excerpt == "" {
				t.Errorf("미리보기 노드 %d에 발췌가 없음", i)
			} else if !strings.Contains(e2eDocMD, excerpt) {
				// 발췌가 원본에 실제로 있는지 — 지어낸 발췌면 실패.
				t.Errorf("미리보기 노드 %d의 발췌가 원본에 없음: %q", i, excerpt)
			}
			seenTags[str(t, n, "confidenceTag")] = true
			st.previewGID = append(st.previewGID, str(t, n, "gid"))
		}
		for _, want := range []string{"EXTRACTED", "INFERRED", "AMBIGUOUS"} {
			if !seenTags[want] {
				t.Errorf("미리보기에 신뢰도 %s 노드가 없음 (있음: %v)", want, seenTags)
			}
		}
	})

	t.Run("06 한 개를 제외하고 커밋한다", func(t *testing.T) {
		if len(st.previewGID) != 3 {
			t.Fatalf("미리보기 gid 3개를 모아야하는데 %d개", len(st.previewGID))
		}
		// 두 번째 노드를 제외 — 세 번째(AMBIGUOUS)는 검수 큐로 간다.
		excluded := st.previewGID[1]

		res := env.client.post("/api/v1/ingest/jobs/"+st.jobID+"/commit",
			map[string]any{"excludedGids": []string{excluded}})
		res.wantStatus(t, http.StatusNoContent, "커밋")

		// 다음 단계가 읽는다 — 잡 상태가 committed로 바뀌었는지.
		job := env.client.get("/api/v1/ingest/jobs/" + st.jobID)
		job.wantStatus(t, http.StatusOK, "커밋 후 잡 조회")
		e2eWantStr(t, job.JSON(t), "state", "committed", "커밋 후 상태")
	})

	t.Run("07 검색에 적재된 2개가 나오고 유형·버킷·발췌가 맞다", func(t *testing.T) {
		// 커밋으로 스토어 파일이 생겼어야 한다 — 통계가 그 파일을 읽는다.
		stats := env.client.get("/api/v1/buckets/" + st.bucketID + "/stats")
		stats.wantStatus(t, http.StatusOK, "커밋 후 통계 조회")
		g, _ := stats.JSON(t)["graph"].(map[string]any)
		if g == nil {
			t.Fatalf("통계에 graph 칸이 없음: %s", truncate(string(stats.Body), 300))
		}
		if avail, _ := g["available"].(bool); !avail {
			t.Errorf("커밋 후 통계 available = false, 기대 true (스토어 파일이 생겼으므로)")
		}
		if got := num(t, g, "nodeCount"); got != 2 {
			t.Errorf("커밋 후 통계 노드 수 = %v, 기대 2 (제외 1개)", got)
		}

		// 검색은 이번 버킷 노드만 본다 — 다른 버킷 잔여물이 섞일 수 있다.
		res := env.client.get("/api/v1/search?q=게이트설계&confidence=all&limit=200")
		res.wantStatus(t, http.StatusOK, "검색")

		mine := filterByBucket(res.Arr(t, "items"), st.bucketID)
		if len(mine) != 2 {
			t.Fatalf("이 버킷의 검색 결과 수 = %d, 기대 2 (전체 %d개: %s)",
				len(mine), len(res.Arr(t, "items")), truncate(string(res.Body), 500))
		}
		for _, it := range mine {
			if str(t, it, "type") == "" {
				t.Errorf("검색 결과에 유형이 없음: %v", it)
			}
			if got := str(t, it, "bucketId"); got != st.bucketID {
				t.Errorf("검색 결과 버킷 = %q, 기대 %q", got, st.bucketID)
			}
			excerpt := str(t, it, "excerpt")
			if excerpt == "" {
				t.Errorf("검색 결과에 발췌가 없음: %v", it)
			} else if !strings.Contains(e2eDocMD, excerpt) {
				t.Errorf("검색 결과 발췌가 원본에 없음: %q", excerpt)
			}
			// 모호하지 않은 것만 뒤 단계(상세·맥락·링크)가 쓴다.
			if str(t, it, "confidenceTag") != "AMBIGUOUS" {
				st.committed = append(st.committed, str(t, it, "gid"))
			} else {
				st.ambiguousGID = str(t, it, "gid")
			}
		}
		// 미리보기 3개 중 1개를 제외했으니 2개가 적재된다.
		// 그중 검수 큐로 간 AMBIGUOUS 1개를 뺀 비모호는 1개다.
		if len(st.committed) != 1 {
			t.Fatalf("적재된 비모호 노드 = %d개, 기대 1 (적재 2개 중 AMBIGUOUS 1개는 검수 큐)",
				len(st.committed))
		}
		if st.ambiguousGID == "" {
			t.Fatal("적재분에서 AMBIGUOUS 노드를 못 찾음 — 검수 큐 단계가 읽을 값이 없다")
		}
	})

	t.Run("08 AMBIGUOUS 노드가 검수 큐에 오른다", func(t *testing.T) {
		res := env.client.get("/api/v1/review/queue?bucketId=" + st.bucketID)
		res.wantStatus(t, http.StatusOK, "검수 큐 조회")

		items := res.Arr(t, "items")
		if len(items) != 1 {
			t.Fatalf("검수 큐 항목 수 = %d, 기대 1 (본문: %s)", len(items), truncate(string(res.Body), 400))
		}
		st.reviewGID = str(t, items[0], "targetGid")

		// 검수 큐에 오른 노드가 검색에서 본 AMBIGUOUS 노드와 같아야 한다 —
		// 두 경로(검수 큐·스토어)가 같은 노드를 가리킨다는 확인이다.
		if st.reviewGID != st.ambiguousGID {
			t.Errorf("검수 큐 대상(%s)과 검색의 AMBIGUOUS 노드(%s)가 다름",
				st.reviewGID, st.ambiguousGID)
		}

		// 제외한 노드는 검수 큐에 없어야 한다.
		for _, g := range st.previewGID {
			if g == st.reviewGID && g == st.previewGID[1] {
				t.Error("제외한 노드가 검수 큐에 올라옴")
			}
		}
		// 그 노드는 아직 검색 기본 조건에 나오면 안 된다.
		search := env.client.get("/api/v1/search?q=게이트설계&limit=200")
		search.wantStatus(t, http.StatusOK, "승인 전 검색")
		for _, it := range filterByBucket(search.Arr(t, "items"), st.bucketID) {
			if str(t, it, "gid") == st.reviewGID {
				t.Error("승인 전인데 AMBIGUOUS 노드가 기본 검색에 나옴")
			}
		}
	})

	t.Run("09 승인하면 검색 기본 조건에 나타난다", func(t *testing.T) {
		res := env.client.post("/api/v1/review/items/"+st.reviewGID+"/approve", nil)
		res.wantStatus(t, http.StatusOK, "검수 승인")
		e2eWantStr(t, res.JSON(t), "confidenceTag", "EXTRACTED", "승인 후 신뢰도 태그")

		// 승격은 응답값만이 아니라 스토어에도 반영돼야 한다 (지시 70 D-56 (나),
		// 명세 §4.6: 승인 시 신뢰도 1.0). 노드 상세로 직접 확인한다.
		node := env.client.get("/api/v1/nodes/" + st.reviewGID)
		node.wantStatus(t, http.StatusOK, "승인 뒤 노드 상세")
		e2eWantStr(t, node.JSON(t), "confidenceTag", "EXTRACTED", "승인 뒤 노드 신뢰도 태그")
		if got := num(t, node.JSON(t), "confidence"); got != 1.0 {
			t.Errorf("승인 뒤 노드 신뢰도 = %v, 기대 1.0 (명세 §4.6) — 본문: %s",
				got, truncate(string(node.Body), 300))
		}

		// 다음 단계가 읽는다 — 적재 2개(결정 EXTRACTED + 승격된 예전 AMBIGUOUS)가
		// 기본 조건(AMBIGUOUS 제외) 검색에 다 나와야 한다.
		search := env.client.get("/api/v1/search?q=게이트설계&limit=200")
		search.wantStatus(t, http.StatusOK, "승인 후 검색")
		mine := filterByBucket(search.Arr(t, "items"), st.bucketID)
		if len(mine) != 2 {
			t.Fatalf("승인 후 검색 결과 수 = %d, 기대 2 (본문: %s)", len(mine), truncate(string(search.Body), 500))
		}
		if !containsGID(mine, st.reviewGID) {
			t.Errorf("승인한 노드(%s)가 기본 검색에 없음 — 지시 53 T2 '검색 기본 조건에 나타남' 불만족",
				st.reviewGID)
		}
	})

	t.Run("10 노드 상세가 유형·발췌를 돌려준다", func(t *testing.T) {
		if len(st.committed) == 0 {
			t.Fatal("이전 단계에서 적재 노드 gid를 못 모음 — 위 단계 실패를 먼저 고쳐야 한다")
		}
		gid := st.committed[0]
		res := env.client.get("/api/v1/nodes/" + gid)
		res.wantStatus(t, http.StatusOK, "노드 상세 조회")

		body := res.JSON(t)
		e2eWantStr(t, body, "gid", gid, "노드 상세 gid")
		e2eWantStr(t, body, "bucketId", st.bucketID, "노드 상세 버킷")
		if str(t, body, "type") == "" {
			t.Error("노드 상세에 유형이 없음")
		}
		excerpt := str(t, body, "excerpt")
		if excerpt == "" {
			t.Error("노드 상세에 발췌가 없음")
		} else if !strings.Contains(e2eDocMD, excerpt) {
			t.Errorf("노드 상세 발췌가 원본에 없음: %q", excerpt)
		}
		// 지시 217 — createdAt은 적재 시각(ISO 형식)이어야 한다.
		createdAt, ok := body["createdAt"].(string)
		if !ok || createdAt == "" {
			t.Errorf("노드 상세 createdAt이 없거나 빈 값: %v (키 있음: %v)", body["createdAt"], ok)
		}
		st.nodeGID = gid
	})

	t.Run("11 원문 맥락이 원본과 일치한다", func(t *testing.T) {
		res := env.client.get("/api/v1/nodes/" + st.nodeGID + "/context")
		res.wantStatus(t, http.StatusOK, "원문 맥락 조회")

		body := res.JSON(t)
		avail, ok := body["contextAvailable"].(bool)
		if !ok {
			t.Fatalf("contextAvailable 칸이 불리언이 아님: %v (본문: %s)",
				body["contextAvailable"], truncate(string(res.Body), 300))
		}
		if !avail {
			t.Fatalf("contextAvailable = false, 기대 true (사유: %v, 본문: %s)",
				body["reason"], truncate(string(res.Body), 400))
		}

		// 발췌가 원본에서 나온 것임을 다시 확인하고, 앞·뒤 맥락도 원본 문장이어야 한다.
		if !strings.Contains(e2eDocMD, str(t, body, "excerpt")) {
			t.Errorf("맥락의 발췌가 원본에 없음: %q", str(t, body, "excerpt"))
		}
		for key, val := range map[string]string{"before": "", "after": ""} {
			_ = val
			got, _ := body[key].(string)
			if got == "" {
				t.Errorf("맥락 %s 이(가) 비어 있음 — 원본에 앞·뒤 문장이 있어야 한다", key)
				continue
			}
			if !strings.Contains(e2eDocMD, got) {
				t.Errorf("맥락 %s 가 원본에 없음: %q", key, got)
			}
		}
	})

	t.Run("12 다른 버킷에 노드 1개를 커밋한다", func(t *testing.T) {
		st.secondID = env.e2eCreateBucket(t, "흐름A 링크 버킷", 911)
		st.job2ID = env.uploadDoc(t, st.secondID, "링크정책.md", e2eDoc2MD)

		preview := env.client.post("/api/v1/ingest/jobs/"+st.job2ID+"/preview", nil)
		preview.wantStatus(t, http.StatusOK, "두 번째 버킷 미리보기")
		nodes, _ := preview.JSON(t)["preview"].(map[string]any)["nodes"].([]any)
		if len(nodes) < 2 {
			t.Fatalf("두 번째 버킷 미리보기에 노드가 2개 미만임: %s", truncate(string(preview.Body), 300))
		}
		st.secondNode = str(t, nodes[0].(map[string]any), "gid")

		// 지시 53 T2는 '노드 1개 커밋'이다 — 나머지는 제외한다.
		// 전부 커밋하면 뒤 단계(양쪽 링크·재구축)의 노드 수가 예상과 달라진다.
		var excluded []string
		for _, raw := range nodes[1:] {
			excluded = append(excluded, str(t, raw.(map[string]any), "gid"))
		}
		commit := env.client.post("/api/v1/ingest/jobs/"+st.job2ID+"/commit",
			map[string]any{"excludedGids": excluded})
		commit.wantStatus(t, http.StatusNoContent, "두 번째 버킷 커밋")

		// 다음 단계가 읽는다 — 두 번째 버킷에 그 노드 1개만 들어갔는지.
		search := env.client.get("/api/v1/search?q=링크정책&confidence=all&limit=200")
		search.wantStatus(t, http.StatusOK, "두 번째 버킷 검색")
		mine := filterByBucket(search.Arr(t, "items"), st.secondID)
		if len(mine) != 1 || str(t, mine[0], "gid") != st.secondNode {
			t.Fatalf("두 번째 버킷 검색 결과 = %d개, 기대 1개(%s): %s",
				len(mine), st.secondNode, truncate(string(search.Body), 400))
		}
	})

	t.Run("13 크로스 버킷 링크를 만든다", func(t *testing.T) {
		res := env.client.post("/api/v1/nodes/"+st.nodeGID+"/links", map[string]any{
			"targetGid": st.secondNode,
			"linkType":  "REFERENCES",
			"note":      "흐름 A 통합 테스트 링크",
		})
		res.wantStatus(t, http.StatusCreated, "크로스 버킷 링크 생성")
		body := res.JSON(t)
		e2eWantStr(t, body, "sourceGid", st.nodeGID, "링크 소스")
		e2eWantStr(t, body, "targetGid", st.secondNode, "링크 대상")
		e2eWantStr(t, body, "linkType", "REFERENCES", "링크 유형")

		// 링크 기록 파일이 조립이 주입한 임시 루트에 생겼어야 한다.
		linkFile := filepath.Join(env.paths.LinksDir, st.bucketID+".md")
		if !e2eFileExists(linkFile) {
			t.Errorf("링크 기록 파일이 임시 루트에 없음: %s", linkFile)
		}

		// 반대 방향도 링크한다. 간선은 소스 버킷 스토어에 살기 때문에
		// 소스 버킷이 사라지면 그 간선도 사라진다 — 그래서 '삭제 후 dangling'은
		// 살아남는 버킷이 사라진 버킷을 가리키는 링크로 확인해야 한다 (지시 53 T2).
		// 명세 §4.4 464행: 대상 버킷이 삭제됐으면 링크 조회는 dangling:true로 200.
		rev := env.client.post("/api/v1/nodes/"+st.secondNode+"/links", map[string]any{
			"targetGid": st.nodeGID,
			"linkType":  "REFERENCES",
			"note":      "흐름 A 통합 테스트 역방향 링크",
		})
		rev.wantStatus(t, http.StatusCreated, "역방향 크로스 버킷 링크 생성")
	})

	t.Run("14 링크와 역링크 양쪽에서 보이고 양쪽 스토어를 queried 한다", func(t *testing.T) {
		// 순방향 — 소스 버킷 스토어에서 대상을 찾는다.
		fwd := env.client.get("/api/v1/nodes/" + st.nodeGID + "/links")
		fwd.wantStatus(t, http.StatusOK, "링크 조회")
		if !containsGID(fwd.Arr(t, "items"), st.secondNode) {
			t.Fatalf("순방향 링크에 대상 노드가 없음: %s", truncate(string(fwd.Body), 400))
		}

		// 역링크 조회 스토어 수는 여기서 정확히 세지 않는다 (지시 76 D-62).
		//
		// 예전에는 '활성 버킷 수'를 먼저 세고 그 값과 정확히 비교했다. 그 방식은 공유
		// DB에서 성립할 수 없다 — 통합 테스트는 개발 DB를 서로 공유하므로 전역 버킷 수는
		// 어떤 시점에도 고정값이 아니다. 지시 75가 쓴 '안정 구간'(세기 전 → 조회 → 세기
		// 후, 전==후면 비교)도 못 막었다: 병렬 테스트가 버킷 하나를 지우고 다른 테스트가
		// 하나를 만들면 전 160 → 조회 시점 159 → 후 160 이 되어 흔들림이 안 보인다.
		// 그래서 정확 일치를 삭제하고 최소값만 남긴다. 이 삭제는 지시 75의
		// '단언 삭제 금지'를 한해 푸는 것이다.
		//
		// 정확한 개수는 격리된 단위 테스트가 검증한다 — 가짜 버킷 서비스와 임시 폴더
		// 스토어를 쓰는 graphhandler 테스트가 대상 버킷 중복 제거(활성 5개면 5),
		// 아카이브된 대상 버킷(활성 3개 + 대상 1 = 4), 실패 스토어 세는 법을 단언한다.
		// 통합 테스트에서 같은 값을 다시 세는 것은 중복이면서 경합한다.
		rev := env.client.get("/api/v1/nodes/" + st.secondNode + "/backlinks")
		rev.wantStatus(t, http.StatusOK, "역링크 조회")

		// 역방향 — 대상 버킷 스토어에서도 소스를 찾아야 한다 (양쪽 스토어 조회).
		revBody := rev.JSON(t)
		if !containsGID(rev.Arr(t, "items"), st.nodeGID) {
			t.Fatalf("역링크에 소스 노드가 없음: %s", truncate(string(rev.Body), 400))
		}
		meta, _ := revBody["meta"].(map[string]any)
		if meta == nil {
			t.Fatalf("역링크에 meta 칸이 없음: %s", truncate(string(rev.Body), 300))
		}
		// 핵심: 양쪽(소스 버킷·대상 버킷) 스토어를 봤다는 것 — 최소 2개여야 한다.
		queried := num(t, meta, "storesQueried")
		if queried < 2 {
			t.Errorf("역링크 meta.storesQueried = %v, 최소 2 (양쪽 스토어를 봐야한다)", queried)
		}
		// 실패한 스토어 수는 숫자로 있어야 한다 — 조회 실패가 조용히 삼워지면 안 된다.
		if got, ok := meta["failedStores"].(float64); !ok {
			t.Errorf("역링크 meta.failedStores가 숫자가 아님: %v (본문: %s)",
				meta["failedStores"], truncate(string(rev.Body), 300))
			return
		} else if got < 0 {
			t.Errorf("역링크 meta.failedStores = %v, 0 이상이어야 한다", got)
		}
	})

	t.Run("15 태그 규칙을 만들고 재계산한다", func(t *testing.T) {
		// 태그를 먼저 만든다 — 규칙은 태그를 가리켜야 한다.
		tagID := env.e2eCreateTag(t, "흐름A검증")

		// 규칙 표현식은 태그 규칙 문법(필드=값)을 쓴다 — 커밋된 노드 유형과 맞아야 한다.
		rule := env.client.post("/api/v1/tags/rules", map[string]any{
			"name":       "흐름A 규칙",
			"expression": "kind=Decision",
			"tagId":      tagID,
		})
		rule.wantStatus(t, http.StatusCreated, "태그 규칙 생성")
		st.tagRuleID = str(t, rule.JSON(t), "id")

		recalc := env.client.post("/api/v1/tags/recalculate", nil)
		recalc.wantStatus(t, http.StatusOK, "태그 재계산")
		if got := num(t, recalc.JSON(t), "ruleCount"); got < 1 {
			t.Errorf("재계산 규칙 수 = %v, 기대 1 이상", got)
		}
	})

	t.Run("16 그 유형 노드에 태그가 붙는다", func(t *testing.T) {
		// 규칙에 맞는 노드 유형을 먼저 확인한다 — 자료가 잘못이면 이 단계가 알린다.
		res := env.client.get("/api/v1/nodes/" + st.nodeGID)
		res.wantStatus(t, http.StatusOK, "태그 확인 대상 노드 조회")
		if typ := str(t, res.JSON(t), "type"); typ != "Decision" {
			t.Fatalf("테스트 자료 준비 실패: 첫 노드 유형 = %q, 기대 'Decision'", typ)
		}

		// 다음 단계가 읽는 값으로 확인한다 — 태그 조건 검색(POST /search, tags[])에
		// 이 노드가 나와야 부여가 된 것이다. 검색 항목에 태그 칸이 없으므로
		// '태그로 걸러낸다'는 행동 그 자체가 부여의 확인 경로다.
		search := env.client.post("/api/v1/search", map[string]any{
			"q":          "게이트설계",
			"confidence": "all",
			"tags":       []string{"흐름A검증"},
			"limit":      200,
		})
		search.wantStatus(t, http.StatusOK, "태그 조건 검색")

		found := false
		for _, it := range filterByBucket(search.Arr(t, "items"), st.bucketID) {
			if str(t, it, "gid") == st.nodeGID {
				found = true
			}
		}
		if !found {
			t.Errorf("태그 재계산 후 노드 %s 가 태그 '흐름A검증' 조건 검색에 안 나옴 (부여 실패): %s",
				st.nodeGID, truncate(string(search.Body), 400))
		}
	})

	t.Run("17 리포트에 핵심 개념·놀라운 연결 형식이 있다", func(t *testing.T) {
		// 리포트는 그래프 전체에서 계산한다. 놀라운 연결(지시 38 D-30)은
		// '서로 다른 커뮤니티를 잇는 간선'이 있어야 나오는데, 이 흐름의 그래프는
		// 노드가 적어 커뮤니티 분리가 안 된다 — 그래서 형식(배열)과 값이 있는 칸만 확인한다.
		// 놀라운 연결 계산의 정확성은 reporthandler 단위 테스트가 따로 검증한다.
		res := env.client.get("/api/v1/graph/report")
		res.wantStatus(t, http.StatusOK, "리포트 조회")

		body := res.JSON(t)
		for _, key := range []string{"keyConcepts", "subsystems", "surprisingLinks"} {
			raw, ok := body[key]
			if !ok {
				t.Errorf("리포트에 %s 칸이 없음", key)
				continue
			}
			if _, ok := raw.([]any); !ok {
				t.Errorf("리포트 %s 가 배열이 아님: %v", key, raw)
			}
		}
		// 핵심 개념·서브시스템은 값이 있어야 한다 — 노드와 간선이 있는데 못 뽑으면 결함.
		for _, key := range []string{"keyConcepts", "subsystems"} {
			if got := len(body[key].([]any)); got == 0 {
				t.Errorf("리포트 %s 가 비어 있음 — 노드가 있는데 개념을 못 뽑았는지 확인", key)
			}
		}
	})

	t.Run("18 알림 목록에 인제스트 커밋 알림이 있다", func(t *testing.T) {
		res := env.client.get("/api/v1/notifications?limit=100")
		res.wantStatus(t, http.StatusOK, "알림 목록 조회")

		// 이 테스트가 만든 두 잡의 커밋 알림이 있어야 한다.
		var titles []string
		for _, it := range res.Arr(t, "items") {
			titles = append(titles, str(t, it, "title"))
		}
		var hit int
		for _, title := range titles {
			if title == "인제스트 완료" {
				hit++
			}
		}
		if hit < 2 {
			t.Errorf("'인제스트 완료' 알림 수 = %d, 기대 2 이상 (커밋 2건) — 목록: %v", hit, titles)
		}
	})

	t.Run("19 백업을 실행한다", func(t *testing.T) {
		res := env.client.post("/api/v1/backups", map[string]any{
			"kind":          "manual",
			"includesGraph": true,
		})
		res.wantStatus(t, http.StatusAccepted, "백업 실행")

		body := res.JSON(t)
		e2eWantStr(t, body, "state", "succeeded", "백업 상태")
		st.backupID = str(t, body, "id")

		// 백업 목록에서 그 행을 다시 읽고, 백업 루트에 파일이 실제로 생겼는지 본다.
		// (경로 값 자체는 단언하지 않는다 — 임시 절대 경로라 환경마다 다르므로
		//  존재 여부만 보고, 없으면 임시 루트를 안 쓴다는 뜻이라 실패로 본다.)
		list := env.client.get("/api/v1/backups/")
		list.wantStatus(t, http.StatusOK, "백업 목록 조회")
		var listed bool
		for _, it := range list.Arr(t, "items") {
			if str0(it, "id") == st.backupID {
				listed = true
			}
		}
		if !listed {
			t.Errorf("백업 목록에 방금 만든 백업(%s)이 없음: %s",
				st.backupID, truncate(string(list.Body), 300))
		}

		root := filepath.Join(env.root, "backups")
		entries, err := os.ReadDir(root)
		if err != nil {
			t.Errorf("백업 루트를 읽을 수 없음 (임시 루트를 안 쓰는 게 원인일 수 있음): %v", err)
			return
		}
		if len(entries) == 0 {
			t.Error("백업 루트가 비어 있음 — 백업이 임시 루트에 안 쓰였는지 확인")
		}
	})

	t.Run("20 스토어를 재구축해도 노드·링크·제외가 유지된다", func(t *testing.T) {
		// 재구축 전 값을 읽는다 — 다음 단언의 기준이다.
		beforeStats := env.client.get("/api/v1/buckets/" + st.bucketID + "/stats")
		beforeStats.wantStatus(t, http.StatusOK, "재구축 전 통계")
		beforeGraph := beforeStats.JSON(t)["graph"].(map[string]any)
		beforeNodes := num(t, beforeGraph, "nodeCount")

		beforeLinks := env.client.get("/api/v1/nodes/" + st.nodeGID + "/links")
		beforeLinks.wantStatus(t, http.StatusOK, "재구축 전 링크")

		res := env.client.post("/api/v1/stores/rebuild", map[string]any{"bucketId": st.bucketID})
		res.wantStatus(t, http.StatusOK, "스토어 재구축")

		// 재구축 뒤에도 같은 수여야 한다 — 노드(제외 1개 포함 3개 중 적재분), 링크 유지.
		afterStats := env.client.get("/api/v1/buckets/" + st.bucketID + "/stats")
		afterStats.wantStatus(t, http.StatusOK, "재구축 후 통계")
		afterGraph := afterStats.JSON(t)["graph"].(map[string]any)
		afterNodes := num(t, afterGraph, "nodeCount")
		if afterNodes != beforeNodes {
			t.Errorf("재구축 후 노드 수 = %v, 재구축 전 %v — 유지되어야 한다", afterNodes, beforeNodes)
		}

		afterLinks := env.client.get("/api/v1/nodes/" + st.nodeGID + "/links")
		afterLinks.wantStatus(t, http.StatusOK, "재구축 후 링크")
		if !containsGID(afterLinks.Arr(t, "items"), st.secondNode) {
			t.Errorf("재구축 후 크로스 버킷 링크가 사라짐: %s", truncate(string(afterLinks.Body), 400))
		}

		// 검색에서도 같은 세트가 나와야 한다 (적재 2개 — 검수 승인분 포함).
		search := env.client.get("/api/v1/search?q=게이트설계&limit=200")
		search.wantStatus(t, http.StatusOK, "재구축 후 검색")
		if got := len(filterByBucket(search.Arr(t, "items"), st.bucketID)); got != 2 {
			t.Errorf("재구축 후 검색 결과 수 = %d, 기대 2", got)
		}
	})

	t.Run("21 버킷을 아카이브한다", func(t *testing.T) {
		res := env.client.del("/api/v1/buckets/" + st.bucketID)
		res.wantStatus(t, http.StatusOK, "버킷 아카이브")
		e2eWantStr(t, res.JSON(t), "status", "archived", "아카이브 상태")

		// 다음 단계가 읽는다 — 활성 목록에서 빠졌는지.
		if containsBucket(getAllItems(t, env.client, "/api/v1/buckets/"), st.bucketID) {
			t.Error("아카이브했는데 활성 목록에 남아 있음")
		}
	})

	t.Run("22 완전 삭제 1단계가 확인 토큰과 미리보기를 준다", func(t *testing.T) {
		res := env.client.del("/api/v1/buckets/" + st.bucketID + "/purge")
		// 활성 버킷이 아니어야 하는데 아카이브했으므로 1단계는 422(미리보기)다.
		res.wantStatus(t, http.StatusUnprocessableEntity, "완전 삭제 1단계")

		body := res.JSON(t)
		tok, ok := body["confirmToken"].(string)
		if !ok || tok == "" {
			t.Fatalf("1단계 응답에 confirmToken 이 없음: %s", truncate(string(res.Body), 400))
		}
		preview, _ := body["preview"].(map[string]any)
		if preview == nil {
			t.Fatalf("1단계 응답에 preview 가 없음: %s", truncate(string(res.Body), 400))
		}
		if got := str(t, preview, "bucketName"); got != "흐름A 코드 버킷" {
			t.Errorf("미리보기 버킷 이름 = %q, 기대 '흐름A 코드 버킷'", got)
		}

		// 2단계는 같은 토큰 + 재입력한 버킷 이름이 있어야 한다.
		res2 := env.client.delBody(http.MethodDelete,
			"/api/v1/buckets/"+st.bucketID+"/purge",
			`{"confirmToken":"`+tok+`","bucketName":"흐름A 코드 버킷"}`)
		res2.wantStatus(t, http.StatusNoContent, "완전 삭제 2단계")

		// 다음 단계가 읽는다 — 활성·아카이브 목록 모두에서 빠졌는지.
		for _, path := range []string{"/api/v1/buckets/", "/api/v1/buckets/?state=archived"} {
			list := env.client.get(path)
			list.wantStatus(t, http.StatusOK, "삭제 후 목록")
			if containsBucket(list.Arr(t, "items"), st.bucketID) {
				t.Errorf("완전 삭제했는데 목록(%s)에 남아 있음", path)
			}
		}
	})

	t.Run("23 다른 버킷의 링크가 dangling 로 보인다", func(t *testing.T) {
		// 간선은 소스 버킷 스토어에 산다. 주 버킷(소스)이 사라지면 그 간선도 사라진다.
		// 그래서 dangling은 '살아남은 버킷이 사라진 버킷을 가리키는 링크'로 확인한다
		// (지시 53 T2, 명세 §4.4 464행 — 대상 버킷 삭제 시 dangling:true로 200).
		res := env.client.get("/api/v1/nodes/" + st.secondNode + "/links")
		res.wantStatus(t, http.StatusOK, "삭제 후 링크 조회")

		items := res.Arr(t, "items")
		if len(items) == 0 {
			t.Fatalf("삭제 후 링크가 비어 있음 — 반대 방향 링크 기록이 남아 dangling 으로 보여야 한다: %s",
				truncate(string(res.Body), 300))
		}
		var dangling bool
		for _, it := range items {
			if str(t, it, "gid") != st.nodeGID {
				continue
			}
			if d, ok := it["dangling"].(bool); ok && d {
				dangling = true
			}
		}
		if !dangling {
			t.Errorf("삭제된 소스 노드(%s)가 dangling 로 표시되지 않음: %s",
				st.nodeGID, truncate(string(res.Body), 400))
		}

		// 사라진 버킷의 스토어를 보지 않는다 — 조회는 살아남은 버킷의 스토어만이다.
		// 라벨이 빈 채로 남아 있으면 대상을 못 찾은 것이다.
		for _, it := range items {
			if str(t, it, "gid") == st.nodeGID && str(t, it, "label") != "" {
				t.Errorf("사라진 버킷 노드인데 라벨이 채워짐: %v", it)
			}
		}
	})

	t.Run("24 같은 파일을 다시 올려 커밋해도 노드 수가 그대로다", func(t *testing.T) {
		// 지시 60 D-46: 문서 노드 gid는 결정적이다 — 원본 식별자는 파일명
		// (잡 ID 제외). 같은 파일을 새 잡으로 다시 올려도 같은 문장이면 같은
		// gid가 나와 MERGE가 중복을 막는다. 앞 단계 버킷은 이미 삭제·정리돼
		// 있으므로 새 버킷에서 독립적으로 확인한다.
		bktID := env.e2eCreateBucket(t, "흐름A 재업로드 버킷", 912)

		job1 := env.uploadDoc(t, bktID, "재업로드.md", e2eDocMD)
		env.commitAll(t, job1)

		stats := env.client.get("/api/v1/buckets/" + bktID + "/stats")
		stats.wantStatus(t, http.StatusOK, "첫 업로드 후 통계")
		g, _ := stats.JSON(t)["graph"].(map[string]any)
		if g == nil {
			t.Fatalf("통계에 graph 칸이 없음: %s", truncate(string(stats.Body), 300))
		}
		if got := num(t, g, "nodeCount"); got != 3 {
			t.Fatalf("첫 업로드 후 통계 노드 수 = %v, 기대 3", got)
		}

		// 같은 파일명을 새 잡으로 다시 업로드·커밋한다 (잡 ID는 달라진다).
		job2 := env.uploadDoc(t, bktID, "재업로드.md", e2eDocMD)
		env.commitAll(t, job2)

		stats2 := env.client.get("/api/v1/buckets/" + bktID + "/stats")
		stats2.wantStatus(t, http.StatusOK, "재업로드 후 통계")
		g2, _ := stats2.JSON(t)["graph"].(map[string]any)
		if g2 == nil {
			t.Fatalf("통계에 graph 칸이 없음: %s", truncate(string(stats2.Body), 300))
		}
		if got := num(t, g2, "nodeCount"); got != 3 {
			t.Errorf("재업로드 후 통계 노드 수 = %v, 기대 정확히 3 (결정적 gid면 중복 없음)", got)
		}
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}

// e2eWantStr은 단계 라벨을 붙여 문자열 칸을 단언한다.
func e2eWantStr(t *testing.T, obj map[string]any, key, want, when string) {
	t.Helper()
	if got := str(t, obj, key); got != want {
		t.Fatalf("%s: %s = %q, 기대 %q", when, key, got, want)
	}
}

// containsBucket은 목록에 버킷 ID가 있는지 본다.
func containsBucket(items []map[string]any, bucketID string) bool {
	for _, it := range items {
		if str0(it, "id") == bucketID {
			return true
		}
	}
	return false
}

// containsGID은 목록에 gid가 있는지 본다.
func containsGID(items []map[string]any, gid string) bool {
	for _, it := range items {
		if str0(it, "gid") == gid {
			return true
		}
	}
	return false
}

// str0은 단언 없이 문자열 칸을 읽는다.
func str0(obj map[string]any, key string) string {
	if s, ok := obj[key].(string); ok {
		return s
	}
	return ""
}

// filterByBucket은 항목 중 지정 버킷 것만 고른다.
func filterByBucket(items []map[string]any, bucketID string) []map[string]any {
	out := make([]map[string]any, 0, len(items))
	for _, it := range items {
		if str0(it, "bucketId") == bucketID {
			out = append(out, it)
		}
	}
	return out
}

// e2eFileExists는 파일이 있는지 본다.
func e2eFileExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

// ── 지시 114 D-100 2번 — 조립 경로 시험: 제외 패턴 (격리 스키마) ─────────────
// 설정 PUT으로 사용자 패턴을 저장하고 업로드에 반영되는지, 설정 검사가
// 400을 내는지 본다. 응답은 기존 흐름처럼 계약 검사(openapi 스키마)를 지난다.

// TestE2EFlowExcludedPatternsUpload는 사용자 패턴이 업로드에 반영되는지 본다.
func TestE2EFlowExcludedPatternsUpload(t *testing.T) {
	env, _ := newFlowAEnv(t)
	bucketID := env.e2eCreateBucket(t, "제외 패턴 버킷", 911)

	t.Run("01 설정 PUT으로 사용자 패턴을 저장한다", func(t *testing.T) {
		body := `{"ingest":{"excludedPatterns":["draft-*"]}}`
		res := env.client.postBody(http.MethodPut, "/api/v1/settings/", body)
		res.wantStatus(t, http.StatusOK, "설정 저장")
	})

	t.Run("02 세 파일을 한 요청으로 업로드하면 둘이 배제되고 잡은 하나", func(t *testing.T) {
		res := env.client.upload("/api/v1/buckets/"+bucketID+"/ingest/documents", map[string]string{
			"draft-notes.md":  "# 초안\n\n무해한 글자\n",
			"secret-notes.md": "# 비밀\n\n무해한 글자\n",
			"guide.md":        "# 가이드\n\n무해한 글자\n",
		})
		res.wantStatus(t, http.StatusAccepted, "문서 업로드")

		body := res.JSON(t)
		if got := num(t, body, "count"); got != 1 {
			t.Fatalf("업로드 잡 수 = %v, 기대 1 (정상 파일 하나만)", got)
		}
		skipped, _ := body["skipped"].([]any)
		if len(skipped) != 2 {
			t.Fatalf("skipped 수 = %d, 기대 2 — 본문: %s", len(skipped), truncate(string(res.Body), 300))
		}
		// 배제된 둘: 사용자 패턴(draft-*)과 내장 시크릿(*secret*).
		reasons := map[string]string{}
		for _, item := range skipped {
			m, ok := item.(map[string]any)
			if !ok {
				t.Fatalf("skipped 항목이 객체가 아님: %v", item)
			}
			reasons[str(t, m, "name")] = str(t, m, "reason")
		}
		if reasons["draft-notes.md"] != "제외 패턴" {
			t.Errorf("draft-notes.md 사유 = %q, 기대 '제외 패턴' (사용자 패턴 draft-*)", reasons["draft-notes.md"])
		}
		if reasons["secret-notes.md"] != "제외 패턴" {
			t.Errorf("secret-notes.md 사유 = %q, 기대 '제외 패턴' (내장 패턴 *secret*)", reasons["secret-notes.md"])
		}
	})

	e2eCheckContract(t)
}

// TestE2EFlowExcludedPatternsLimit는 설정 검사가 51개를 400으로 거절하는지 본다.
func TestE2EFlowExcludedPatternsLimit(t *testing.T) {
	env, _ := newFlowAEnv(t)

	t.Run("01 설정 PUT 51개는 400이다", func(t *testing.T) {
		items := make([]string, 51)
		for i := range items {
			items[i] = "p"
		}
		data, err := json.Marshal(map[string]any{
			"ingest": map[string]any{"excludedPatterns": items},
		})
		if err != nil {
			t.Fatalf("본문 직렬화 실패: %v", err)
		}
		res := env.client.postBody(http.MethodPut, "/api/v1/settings/", string(data))
		res.wantStatus(t, http.StatusBadRequest, "설정 저장 51개")
	})

	e2eCheckContract(t)
}

// TestE2EFlowANodeNotFound는 없는 노드 조회가 404인지 확인한다 (지시 217).
func TestE2EFlowANodeNotFound(t *testing.T) {
	env, _ := newFlowAEnv(t)

	t.Run("01 없는 노드는 404다", func(t *testing.T) {
		// 유효한 형식이지만 없는 gid
		gid := "ws01:bkt-notexist:01JNOTEXIST0000000000000"
		res := env.client.get("/api/v1/nodes/" + gid)
		res.wantStatus(t, http.StatusNotFound, "없는 노드 조회")
	})

	e2eCheckContract(t)
}
