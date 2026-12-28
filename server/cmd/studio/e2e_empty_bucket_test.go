package main

// 지시 56 W1·W2 — 인제스트를 한 번도 하지 않은 빈 버킷의 조회 동작.
//
// 왜 이 테스트가 필요한가:
// 버킷을 만들고 인제스트 전이면 스토어 파일이 없다. 지시 55에서 조회가 없는
// 파일을 만들지 않게 바뀌면서, 이 상태가 조회 실패(503)로 번졌다.
// 명세는 다른 답을 정한다 — 없는 노드는 404(node-not-found), 빈 그래프는 빈 결과.
// 503은 "의존성 없음"(명세 §2 오류 표) 전용이고 데이터 부재가 아니다.

import (
	"net/http"
	"strings"
	"testing"
)

// TestE2EEmptyBucket는 인제스트 0회 버킷의 조회 동작을 검증한다.
func TestE2EEmptyBucket(t *testing.T) {
	env, st := newFlowAEnv(t)

	t.Run("01 빈 버킷을 만든다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "지시56 빈버킷", 955)
	})

	t.Run("02 그래프 조회는 빈 결과를 준다", func(t *testing.T) {
		gid := "ws-01H0000000000000000000000:" + st.bucketID + ":node-01H0000000000000000000000"

		cases := []struct {
			name string
			path string
		}{
			{"그래프 탐색", "/api/v1/graph/explore?buckets=" + st.bucketID},
			{"커뮤니티", "/api/v1/graph/communities"},
			{"이웃", "/api/v1/graph/neighbors?gid=" + gid},
			{"나가는 링크", "/api/v1/nodes/" + gid + "/links"},
			{"백링크", "/api/v1/nodes/" + gid + "/backlinks"},
			{"리포트", "/api/v1/graph/report?buckets=" + st.bucketID},
			{"검색", "/api/v1/search?q=없음"},
			{"제안", "/api/v1/search/suggest?q=없음"},
		}
		for _, c := range cases {
			t.Run(c.name, func(t *testing.T) {
				res := env.client.get(c.path)
				// 빈 그래프는 실패가 아니라 빈 결과다 (503 아님).
				res.wantStatus(t, http.StatusOK, c.name)
				// 지시 56 W2: 응답 본문에 스토어 폴더 경로가 없어야 한다.
				if strings.Contains(string(res.Body), env.paths.StoresDir) {
					t.Errorf("%s 응답에 스토어 폴더 경로가 있음: %s",
						c.name, truncate(string(res.Body), 200))
				}
			})
		}
	})

	t.Run("03 없는 노드는 404 다", func(t *testing.T) {
		gid := "ws-01H0000000000000000000000:" + st.bucketID + ":node-01H0000000000000000000000"

		cases := []struct {
			name string
			path string
		}{
			{"노드 상세", "/api/v1/nodes/" + gid},
			{"원문 확장 컨텍스트", "/api/v1/nodes/" + gid + "/context"},
		}
		for _, c := range cases {
			t.Run(c.name, func(t *testing.T) {
				res := env.client.get(c.path)
				// 명세 §2 오류 표: 없는 노드는 404 node-not-found.
				// 스토어 파일이 없어도 같은 답이다 — 그래프가 비어 있는 것이지
				// 의존성 문제가 아니므로 503이 아니다.
				res.wantStatus(t, http.StatusNotFound, c.name)

				p := res.JSON(t)
				if got := str(t, p, "type"); !strings.HasSuffix(got, "/node-not-found") {
					t.Errorf("%s 오류 type = %q, 기대 …/node-not-found", c.name, got)
				}
				// 지시 56 W2: 경로 노출 금지.
				if strings.Contains(string(res.Body), env.paths.StoresDir) {
					t.Errorf("%s 응답에 스토어 폴더 경로가 있음", c.name)
				}
			})
		}
	})

	t.Run("04 버킷 통계는 그래프를 쓸 수 없다고 알린다", func(t *testing.T) {
		res := env.client.get("/api/v1/buckets/" + st.bucketID + "/stats")
		res.wantStatus(t, http.StatusOK, "버킷 통계")

		body := res.JSON(t)
		graph, ok := body["graph"].(map[string]any)
		if !ok {
			t.Fatalf("통계에 graph 칸이 없음: %s", truncate(string(res.Body), 200))
		}
		if available, ok := graph["available"].(bool); !ok || available {
			t.Errorf("그래프 available = %v, 기대 false (스토어 파일 없음)", graph["available"])
		}
		if strings.Contains(string(res.Body), env.paths.StoresDir) {
			t.Errorf("통계 응답에 스토어 폴더 경로가 있음")
		}
	})

	t.Run("05 스토어 조회 응답에 경로를 싣지 않는다", func(t *testing.T) {
		// 지시 56 W2: 스토어 폴더 절대 경로는 서버 정보다 — 응답에 싣지 않는다.
		// 경로는 조립이 주입한 임시 루트와 같은지 02 단계에서 DB로 확인한다.
		res := env.client.get("/api/v1/stores/" + st.bucketID)
		res.wantStatus(t, http.StatusOK, "스토어 조회")

		if strings.Contains(string(res.Body), env.paths.StoresDir) {
			t.Errorf("스토어 조회 응답에 폴더 경로가 있음: %s", truncate(string(res.Body), 200))
		}
		if strings.Contains(string(res.Body), "storePath") {
			t.Errorf("스토어 조회 응답에 storePath 칸이 있음: %s", truncate(string(res.Body), 200))
		}
	})

	t.Run("06 내보내기는 빈 그래프에서 실패하지 않는다", func(t *testing.T) {
		// 내보내기는 그래프를 읽어 만든다 — 빈 버킷이면 빈 문서다.
		res := env.client.post("/api/v1/wiki/generate", map[string]any{
			"bucketId": st.bucketID,
		})
		// 실패 사유는 그래프 비어 있음일 수 있다 — 5xx가 아니면 통과.
		if res.Status >= 500 {
			t.Errorf("빈 버킷 위키 생성이 5xx: 상태=%d 본문=%s",
				res.Status, truncate(string(res.Body), 200))
		}
		if strings.Contains(string(res.Body), env.paths.StoresDir) {
			t.Errorf("위키 응답에 스토어 폴더 경로가 있음")
		}
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}
