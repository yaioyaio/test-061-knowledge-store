// 지시 222 — 경로 매개변수 퍼센트 인코딩 재현·검증 시험.
//
// 웹은 encodeURIComponent(gid)로 보낸다 (콜론이 %3A). Go의 http 서버는 요청 경로에
// %3A가 있으면 chi.URLParam이 매개변수를 풀지 않은 채(%3A가 남은 채) 돌려줄 수 있다.
// 이 시험은 그 결함을 재현하고(고치기 전 400 확인) 고친 뒤 같은 응답임을 확인한다.

package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

// TestE2EFlowPercentEncodedGID는 %3A로 인코딩한 gid가 콜론 그대로와 같은
// 응답을 돌려주는지 확인한다 (지시 222).
//
// 흐름 A와 같은 방식으로 노드를 적재한 뒤, 노드 상세·링크·역링크·맥락·수동 링크를
// 인코딩된 경로로 부른다. 고치기 전에는 400 invalid-gid가 나고, 고친 뒤에는
// 콜론 그대로와 같은 상태·본문이 나와야 한다.
func TestE2EFlowPercentEncodedGID(t *testing.T) {
	env, st := newFlowAEnv(t)

	// 버킷 생성 + 문서 업로드 + 커밋 — 노드 적재.
	t.Run("00 준비 — 버킷 생성·문서 적재", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "인코딩 재현 버킷", 930)
		jobID := env.uploadDoc(t, st.bucketID, "인코딩-원본.md", e2eDocMD)
		env.commitAll(t, jobID)

		// 미리보기에서 gid를 꺼낸다.
		res := env.client.post("/api/v1/ingest/jobs/"+jobID+"/preview", nil)
		res.wantStatus(t, http.StatusOK, "미리보기")
		body := res.JSON(t)
		preview, _ := body["preview"].(map[string]any)
		if preview == nil {
			t.Fatal("미리보기에 preview 칸이 없음")
		}
		nodes, _ := preview["nodes"].([]any)
		if len(nodes) == 0 {
			t.Fatal("미리보기에 노드가 없음")
		}
		first, _ := nodes[0].(map[string]any)
		st.committed = append(st.committed, str(t, first, "gid"))
		st.nodeGID = st.committed[0]
	})

	gid := st.nodeGID
	if gid == "" {
		t.Fatal("적재된 gid가 없음 — 준비 단계 실패")
	}

	// 콜론을 %3A로 인코딩.
	// 콜론을 %3A로 인코딩 — url.PathEscape는 콜론을 그대로 두므로 수동으로 바꾼다.
	encodedGID := strings.ReplaceAll(gid, ":", "%3A")
	if !strings.Contains(encodedGID, "%3A") {
		t.Fatalf("기대: 콜론이 %%3A로 인코딩됨, 실제: %s", encodedGID)
	}

	// 고치기 전에는 이 단계를 포함해 아래 단계들이 전부 400이 난다.
	// 고친 뒤에는 콜론 그대로와 같은 상태·본문이 나와야 한다.
	t.Run("01 노드 상세 — 인코딩된 gid", func(t *testing.T) {
		resPlain := env.client.get("/api/v1/nodes/" + gid)
		resPlain.wantStatus(t, http.StatusOK, "노드 상세 (콜론 그대로)")

		resEncoded := env.client.get("/api/v1/nodes/" + encodedGID)
		if resEncoded.Status != resPlain.Status {
			t.Errorf("상태 불일치: 인코딩 %d, 그대로 %d — 결함 미해소", resEncoded.Status, resPlain.Status)
			return
		}
		if resEncoded.Status != http.StatusOK {
			t.Errorf("기대 200, 실제 %d", resEncoded.Status)
			return
		}

		// 본문도 같은지 (gid 하나만 비교 — 나머지는 타임스탬프 등 동적 값일 수 있음).
		bodyPlain := resPlain.JSON(t)
		bodyEncoded := resEncoded.JSON(t)
		if str(t, bodyPlain, "gid") != str(t, bodyEncoded, "gid") {
			t.Errorf("gid 불일치: %q vs %q", str(t, bodyPlain, "gid"), str(t, bodyEncoded, "gid"))
		}
	})

	t.Run("02 링크 목록 — 인코딩된 gid", func(t *testing.T) {
		resPlain := env.client.get("/api/v1/nodes/" + gid + "/links")
		resPlain.wantStatus(t, http.StatusOK, "링크 목록 (콜론 그대로)")

		resEncoded := env.client.get("/api/v1/nodes/" + encodedGID + "/links")
		if resEncoded.Status != resPlain.Status {
			t.Errorf("상태 불일치: 인코딩 %d, 그대로 %d", resEncoded.Status, resPlain.Status)
		}
	})

	t.Run("03 역링크 목록 — 인코딩된 gid", func(t *testing.T) {
		resPlain := env.client.get("/api/v1/nodes/" + gid + "/backlinks")
		resPlain.wantStatus(t, http.StatusOK, "역링크 목록 (콜론 그대로)")

		resEncoded := env.client.get("/api/v1/nodes/" + encodedGID + "/backlinks")
		if resEncoded.Status != resPlain.Status {
			t.Errorf("상태 불일치: 인코딩 %d, 그대로 %d", resEncoded.Status, resPlain.Status)
		}
	})

	t.Run("04 원문 맥락 — 인코딩된 gid", func(t *testing.T) {
		resPlain := env.client.get("/api/v1/nodes/" + gid + "/context")
		resPlain.wantStatus(t, http.StatusOK, "원문 맥락 (콜론 그대로)")

		resEncoded := env.client.get("/api/v1/nodes/" + encodedGID + "/context")
		if resEncoded.Status != resPlain.Status {
			t.Errorf("상태 불일치: 인코딩 %d, 그대로 %d", resEncoded.Status, resPlain.Status)
		}
	})

	t.Run("05 수동 링크 생성 — 인코딩된 gid", func(t *testing.T) {
		// 같은 버킷의 두 번째 노드를 만들어 링크 대상으로 쓴다.
		job2ID := env.uploadDoc(t, st.bucketID, "링크-대상.md", e2eDoc2MD)
		env.commitAll(t, job2ID)
		res2 := env.client.post("/api/v1/ingest/jobs/"+job2ID+"/preview", nil)
		res2.wantStatus(t, http.StatusOK, "두 번째 미리보기")
		body2 := res2.JSON(t)
		preview2, _ := body2["preview"].(map[string]any)
		nodes2, _ := preview2["nodes"].([]any)
		if len(nodes2) == 0 {
			t.Fatal("두 번째 미리보기에 노드가 없음")
		}
		first2, _ := nodes2[0].(map[string]any)
		targetGID := str(t, first2, "gid")
		if targetGID == "" {
			t.Fatal("두 번째 노드 gid가 없음")
		}

		// 인코딩된 경로로 수동 링크 생성.
		body := map[string]any{"targetGid": targetGID, "linkType": "REFERENCES"}
		data, _ := json.Marshal(body)
		resEncoded := env.client.postBody(http.MethodPost, "/api/v1/nodes/"+encodedGID+"/links", string(data))
		// 201 또는 409(중복 링크)가 정상 — 400이 아니면 통과.
		if resEncoded.Status == http.StatusBadRequest {
			t.Errorf("기대: 201 또는 409, 실제 400 — 결함 미해소")
		}
	})

	e2eCheckContract(t)
}
