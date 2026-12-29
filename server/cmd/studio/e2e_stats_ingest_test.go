package main

// 지시 129 D-115 — 통계 응답의 최근 인제스트 시각 칸 (명세 4.1·4.2).
//
// 확인하는 것:
//
//	① 끝난 잡이 없는 버킷의 통계에는 그 칸이 없다 (빈 값으로 없음을 속이지 않음)
//	② 인제스트를 커밋한 버킷의 통계에 ingest.lastFinishedAt 이 실린다 (명세 2.6절 모양)
//	③ 워크스페이스 통계의 ingest.lastFinishedAt 은 그 시각보다 이르거나 같다
//	④ 두 응답의 기존 절(buckets·stores·graph)은 그대로 남아 있다
//	⑤ 위 응답들이 openapi 스키마 검사와 시각 모양 검사를 통과한다 (정리 단계)
//
// 왜 조립 경로인가: 완료 시각은 커밋이 실제로 채우는 칸이다. 손으로 심은 행은
// 핸들러가 보는 값과 다를 수 있고, 스키마 검사도 조립이 내보낸 응답만 지난다.
// 흐름 A와 같은 조립(임시 폴더·격리 스키마·가짜 실행기)을 쓴다.

import (
	"net/http"
	"testing"
	"time"
)

// statsField은 응답 본문에서 경로만큼 들어간 뒤 그 칸을 읽는다.
// 칸이 없거나 중간이 절이 아니면 false — 칸의 유무가 이 시험의 절반이다.
func statsField(body map[string]any, path ...string) (any, bool) {
	node := any(body)
	for _, key := range path {
		next, ok := node.(map[string]any)
		if !ok {
			return nil, false
		}
		node, ok = next[key]
		if !ok {
			return nil, false
		}
	}
	return node, true
}

// TestE2EStatsLastIngest는 인제스트가 끝난 뒤 두 통계의 시각 칸을 검증한다.
func TestE2EStatsLastIngest(t *testing.T) {
	env, st := newFlowAEnv(t)
	var bucketLast string

	t.Run("01 버킷을 만들고 커밋 전에는 칸이 없다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "지시129 최근인제스트", 957)

		// 인제스트 전에는 끝난 잡이 없다 — 칸이 없어야 한다.
		res := env.client.get("/api/v1/buckets/" + st.bucketID + "/stats")
		res.wantStatus(t, http.StatusOK, "버킷 통계")
		if v, ok := statsField(res.JSON(t), "ingest", "lastFinishedAt"); ok {
			t.Errorf("끝난 잡이 없는데 버킷 통계에 칸이 있다 — 값 %v", v)
		}
		// 기존 세 칸은 그대로 있어야 한다 — 새 칸을 더하면서 지우지 않았는지.
		ingest, ok := statsField(res.JSON(t), "ingest")
		if !ok {
			t.Fatalf("버킷 통계에 ingest 절이 없음: %s", truncate(string(res.Body), 300))
		}
		for _, key := range []string{"jobCount", "queuedCount", "runningCount"} {
			if _, ok := ingest.(map[string]any)[key]; !ok {
				t.Errorf("버킷 통계의 ingest에 %s 칸이 없음", key)
			}
		}
	})

	t.Run("02 문서를 커밋하면 버킷 통계에 끝난 시각이 실린다", func(t *testing.T) {
		jobID := env.uploadDoc(t, st.bucketID, "최근인제스트.md",
			"# 최근 인제스트\n\n통계의 시각 칸을 확인하는 문서.\n")
		env.commitAll(t, jobID)

		res := env.client.get("/api/v1/buckets/" + st.bucketID + "/stats")
		res.wantStatus(t, http.StatusOK, "버킷 통계")

		v, ok := statsField(res.JSON(t), "ingest", "lastFinishedAt")
		if !ok {
			t.Fatalf("커밋 후 버킷 통계에 최근 인제스트 시각 칸이 없음: %s",
				truncate(string(res.Body), 300))
		}
		got, isStr := v.(string)
		if !isStr {
			t.Fatalf("칸이 문자열이 아님 — %v", v)
		}
		at, err := time.Parse(time.RFC3339, got)
		if err != nil {
			t.Fatalf("시각이 명세 2.6절 모양이 아님 — %q (%v)", got, err)
		}
		// 방금 커밋했다 — 몇 분 전이어야 한다. 훨씬 오래된 값이면 다른 잡을 집었다는 뜻이다.
		if d := time.Since(at); d > 10*time.Minute || d < -time.Minute {
			t.Errorf("최근 인제스트 시각 = %s — 방금 커밋한 잡의 시각이 아니다", got)
		}
		bucketLast = got
	})

	t.Run("03 워크스페이스 통계는 그 시각보다 이르거나 같다", func(t *testing.T) {
		res := env.client.get("/api/v1/workspace/stats")
		res.wantStatus(t, http.StatusOK, "워크스페이스 통계")

		body := res.JSON(t)
		v, ok := statsField(body, "ingest", "lastFinishedAt")
		if !ok {
			t.Fatalf("커밋 후 워크스페이스 통계에 최근 인제스트 시각 칸이 없음: %s",
				truncate(string(res.Body), 300))
		}
		got, isStr := v.(string)
		if !isStr {
			t.Fatalf("칸이 문자열이 아님 — %v", v)
		}
		at, err := time.Parse(time.RFC3339, got)
		if err != nil {
			t.Fatalf("시각이 명세 2.6절 모양이 아님 — %q (%v)", got, err)
		}
		// 전 버킷에서 가장 늦은 값이다 — 이 버킷의 값보다 늦을 수 없다.
		mine, _ := time.Parse(time.RFC3339, bucketLast)
		if at.After(mine.Add(time.Minute)) {
			t.Errorf("워크스페이스 시각(%s)이 이 버킷 시각(%s)보다 늦다", got, bucketLast)
		}

		// 기존 세 절은 그대로 남아 있어야 한다.
		for _, key := range []string{"buckets", "stores", "graph"} {
			if _, ok := statsField(body, key); !ok {
				t.Errorf("워크스페이스 통계에 %s 절이 없음: %s", key,
					truncate(string(res.Body), 300))
			}
		}
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}
