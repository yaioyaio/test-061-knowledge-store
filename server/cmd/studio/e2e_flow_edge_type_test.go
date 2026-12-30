// 지시 225 — 적재한 엣지의 관계 유형이 화면에서 전부 RELATED로 나오는 결함 재현·검증.
//
// 미리보기 간선의 edgeType이 커밋 때 스토어 속성으로 저장되는데, 조회 뷰가
// 라벨(type(r))을 읽어서 항상 RELATED로 보이는 결함. 이 시험은 그 결함을 재현하고
// 고친 뒤에는 유형이 그대로 보이는지 확인한다.

package main

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
)

// TestE2EFlowEdgeType은 적재한 간선의 유형이 links·backlinks 응답에
// 그대로 나오는지 확인한다 (지시 225).
//
// 새 버킷에 문서를 업로드하고 커밋하지 않은 상태로 미리보기를 UPDATE해
// 유형이 있는 간선을 넣고 커밋한다. 그리고 링크·역링크 조회에서 유형이 보이는지 확인한다.
func TestE2EFlowEdgeType(t *testing.T) {
	env, st := newFlowAEnv(t)

	// 새 버킷 생성 + 문서 업로드 (커밋하지 않음).
	t.Run("00 준비 — 버킷 생성·문서 업로드", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "간선 유형 버킷2", 941)
		st.jobID = env.uploadDoc(t, st.bucketID, "간선-원본2.md", e2eDocMD)
	})

	// 미리보기를 UPDATE해 유형 있는 간선을 넣고 커밋.
	t.Run("01 미리보기에 간선 추가·커밋", func(t *testing.T) {
		// 미리보기를 읽는다.
		res := env.client.post("/api/v1/ingest/jobs/"+st.jobID+"/preview", nil)
		res.wantStatus(t, http.StatusOK, "미리보기 조회")
		body := res.JSON(t)
		preview, _ := body["preview"].(map[string]any)
		if preview == nil {
			t.Fatal("미리보기에 preview 칸이 없음")
		}
		nodes, _ := preview["nodes"].([]any)
		if len(nodes) < 2 {
			t.Fatal("미리보기에 노드가 2개 미만 — 간선 시험에 부족")
		}
		first, _ := nodes[0].(map[string]any)
		second, _ := nodes[1].(map[string]any)
		gid1 := str(t, first, "gid")
		gid2 := str(t, second, "gid")
		if gid1 == "" || gid2 == "" {
			t.Fatal("미리보기 노드에 gid가 없음")
		}

		// 간선을 추가한다 — 유형 CALLS와 REFERENCES.
		edges := []map[string]any{
			{
				"srcGid":        gid1,
				"dstGid":        gid2,
				"edgeType":      "CALLS",
				"confidenceTag": "EXTRACTED",
				"confidence":    1.0,
				"source":        "test",
			},
			{
				"srcGid":        gid2,
				"dstGid":        gid1,
				"edgeType":      "REFERENCES",
				"confidenceTag": "EXTRACTED",
				"confidence":    1.0,
				"source":        "test",
			},
		}
		preview["edges"] = edges

		// 미리보기를 UPDATE한다.
		data, err := json.Marshal(preview)
		if err != nil {
			t.Fatalf("미리보기 직렬화 실패: %v", err)
		}
		if _, err := env.pool.Exec(context.Background(),
			"UPDATE ingest_job SET preview = $1 WHERE id = $2", data, st.jobID); err != nil {
			t.Fatalf("미리보기 UPDATE 실패: %v", err)
		}

		// 커밋 — 간선이 스토어에 들어간다.
		commit := env.client.post("/api/v1/ingest/jobs/"+st.jobID+"/commit", nil)
		commit.wantStatus(t, http.StatusNoContent, "커밋")

		// 다음 단계가 읽을 값들을 저장한다.
		st.nodeGID = gid1
		st.secondNode = gid2
		st.committed = append(st.committed, gid1, gid2)
	})

	// 고치기 전에는 이 단계들이 RELATED로 나온다. 고친 뒤에는 CALLS·REFERENCES로 나와야 한다.
	t.Run("02 링크 조회에 유형이 보인다", func(t *testing.T) {
		res := env.client.get("/api/v1/nodes/" + st.nodeGID + "/links")
		res.wantStatus(t, http.StatusOK, "링크 조회")
		items := res.Arr(t, "items")
		if len(items) == 0 {
			t.Fatal("링크가 없음")
		}
		// 첫 번째 링크의 edgeType을 확인 — CALLS 또는 REFERENCES여야 한다.
		got := str(t, items[0], "edgeType")
		if got != "CALLS" && got != "REFERENCES" {
			t.Errorf("링크 edgeType = %q, 기대 CALLS 또는 REFERENCES — 결함 미해소", got)
		}
	})

	t.Run("03 역링크 조회에 유형이 보인다", func(t *testing.T) {
		res := env.client.get("/api/v1/nodes/" + st.nodeGID + "/backlinks")
		res.wantStatus(t, http.StatusOK, "역링크 조회")
		items := res.Arr(t, "items")
		if len(items) == 0 {
			t.Fatal("역링크가 없음")
		}
		got := str(t, items[0], "edgeType")
		if got != "CALLS" && got != "REFERENCES" {
			t.Errorf("역링크 edgeType = %q, 기대 CALLS 또는 REFERENCES — 결함 미해소", got)
		}
	})

	e2eCheckContract(t)
}
