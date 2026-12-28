// 흐름 B — 저장소 인제스트에서 커밋까지 (지시 53 T3).
//
// 밟는 경로: 흐름 A와 같은 조립(buildApp)인데 워커 자리만 실제 실행기(ExecRunner)로 채운다.
// 서버가 os/exec로 `python3 -m studio_ingest run {jobId}`를 띄우고, 워커가 임시 저장소
// 루트의 고정 자료(graphify-out/graph.json)를 읽어 미리보기를 써 넣는다. LLM은 부르지 않는다.
//
// 고정 자료: 노드 4개·간선 3개 (networkx node-link JSON — 명세 §4.5 부록 F1 형식).
// python3나 워커를 쓸 수 없으면 건너뛰지 않고 실패로 보고한다 (지시 53 T3).

package main

import (
	"context"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// 흐름 B 고정 자료 — 노드 4개·간선 3개.
// 간선 신뢰도는 EXTRACTED 2개·INFERRED 1개로 섞어 변환 규칙을 확인한다.
const e2eGraphJSON = `{
  "nodes": [
    {"id": "n1", "label": "게이트 설계 결정", "file_type": "Decision", "source_file": "docs/gate.md"},
    {"id": "n2", "label": "스토어 분할 규칙", "file_type": "Concept", "source_file": "docs/store.md"},
    {"id": "n3", "label": "인제스트 잡 상태", "file_type": "Function", "source_file": "src/job.py"},
    {"id": "n4", "label": "검수 큐 승인", "file_type": "Decision", "source_file": "docs/review.md"}
  ],
  "links": [
    {"source": "n1", "target": "n2", "relation": "REFERENCES", "confidence": "EXTRACTED", "confidence_score": 1.0},
    {"source": "n1", "target": "n3", "relation": "DECIDES", "confidence": "EXTRACTED", "confidence_score": 1.0},
    {"source": "n4", "target": "n2", "relation": "REFERENCES", "confidence": "INFERRED", "confidence_score": 0.6}
  ]
}`

// e2eWorkerEnv는 워커 실행에 필요한 값(인터프리터·워커 폴더)을 돌려준다.
// 없으면 건너뛰지 않고 실패로 보고한다 (지시 53 T3).
func e2eWorkerEnv(t *testing.T) (pythonBin, workerDir string) {
	t.Helper()

	// 인터프리터 — 환경변수가 있으면 그 값, 없으면 PATH의 python3.
	// 값 자체는 출력하지 않는다 (지시: 접속 환경변수 값 읽기·출력 금지).
	pythonBin = os.Getenv("INGEST_PYTHON")
	if pythonBin == "" {
		found, err := exec.LookPath("python3")
		if err != nil {
			t.Fatalf("흐름 B에 필요한 python3을 찾지 못함: %v — 이 흐름은 실행 불가 상태이므로 "+
				"건너뛰지 않고 실패로 보고한다 (지시 53 T3)", err)
		}
		pythonBin = found
	}

	// 워커 폴더 — 저장소의 ingest/. 실행기가 이 폴더에서 `-m studio_ingest`를 부른다.
	workerDir = os.Getenv("INGEST_DIR")
	if workerDir == "" {
		// 이 테스트 파일은 server/cmd/studio에 있다 — 저장소 루트는 그 네 단계 위다.
		wd, err := os.Getwd()
		if err != nil {
			t.Fatalf("작업 폴더 확인 실패: %v", err)
		}
		workerDir = filepath.Clean(filepath.Join(wd, "..", "..", "..", "ingest"))
	}
	if info, err := os.Stat(filepath.Join(workerDir, "studio_ingest", "__main__.py")); err != nil || info.IsDir() {
		t.Fatalf("워커 폴더에 studio_ingest 패키지가 없음: %v", err)
	}

	// 워커가 실제로 도는지 먼저 확인한다 — 여기서 어긋나면 흐름 자체를 타지 못한다.
	// 확인도 워커 폴더에서 한다: 실행기가 `-m studio_ingest`를 부르는 폴더와 같아야 해서다.
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	check := exec.CommandContext(ctx, pythonBin, "-c", "import psycopg, studio_ingest.repo_etl")
	check.Dir = workerDir
	out, err := check.CombinedOutput()
	if err != nil {
		t.Fatalf("워커를 불러올 수 없음 (의존성·패키지 확인): %v — 출력: %s",
			err, truncate(string(out), 400))
	}
	return pythonBin, workerDir
}

// TestE2EFlowBRepository는 저장소 인제스트 흐름을 실제 워커로 밟는다.
func TestE2EFlowBRepository(t *testing.T) {
	pythonBin, workerDir := e2eWorkerEnv(t)

	// 워커는 DATABASE_URL 환경변수를 직접 읽는다 — 테스트가 만든 풀과 같은 접속 값을 넘긴다
	// (값은 읽거나 출력하지 않는다). 이 값이 없으면 워커가 종료 코드 2로 끝난다.
	t.Setenv("DATABASE_URL", testDatabaseURL)

	// 임시 저장소 루트 — REPO_ROOT로 넘긴다. 실행기가 자식 프로세스에 이 값을 통과시킨다.
	repoRoot := t.TempDir()
	t.Setenv("REPO_ROOT", repoRoot)

	// 저장소 폴더와 고정 자료를 만든다.
	repoPath := filepath.Join(repoRoot, "demo-repo")
	if err := os.MkdirAll(filepath.Join(repoPath, "graphify-out"), 0o750); err != nil {
		t.Fatalf("저장소 폴더 생성 실패: %v", err)
	}
	if err := os.WriteFile(filepath.Join(repoPath, "graphify-out", "graph.json"),
		[]byte(e2eGraphJSON), 0o600); err != nil {
		t.Fatalf("고정 자료 쓰기 실패: %v", err)
	}

	env := e2eAssembleWithWorker(t, pythonBin, workerDir)
	bucketID := env.e2eCreateBucket(t, "흐름B 저장소 버킷", 920)
	var jobID string

	t.Run("01 저장소를 연결하면 잡이 만들어진다", func(t *testing.T) {
		res := env.client.post("/api/v1/buckets/"+bucketID+"/ingest/repos", map[string]any{
			"path": repoPath,
			"name": "demo-repo",
		})
		res.wantStatus(t, http.StatusAccepted, "저장소 연결")
		e2eWantStr(t, res.JSON(t), "kind", "repository", "연결 잡 종류")
		e2eWantStr(t, res.JSON(t), "status", "queued", "연결 잡 상태")

		jobID = str(t, res.JSON(t), "jobId")
		if jobID == "" {
			t.Fatal("저장소 연결 응답에 jobId가 없음")
		}
	})

	t.Run("02 워커가 미리보기를 준비한다", func(t *testing.T) {
		if jobID == "" {
			t.Fatal("이전 단계에서 잡 ID를 못 모음")
		}
		// 실제 워커 프로세스가 끝날 때까지 기다린다 — 최대 60초, 0.5초 간격.
		ready := waitFor(t, 60*time.Second, func() bool {
			r := env.client.get("/api/v1/ingest/jobs/" + jobID)
			if r.Status != http.StatusOK {
				return false
			}
			return str(t, r.JSON(t), "state") == "preview_ready"
		})
		if !ready {
			job := env.client.get("/api/v1/ingest/jobs/" + jobID)
			state := "(조회 실패)"
			if job.Status == http.StatusOK {
				state = str(t, job.JSON(t), "state")
			}
			t.Fatalf("60초 안에 미리보기가 준비되지 않음 (마지막 상태: %s, 본문: %s)",
				state, truncate(string(job.Body), 400))
		}
	})

	t.Run("03 미리보기에 노드 4개·간선 3개가 있다", func(t *testing.T) {
		res := env.client.post("/api/v1/ingest/jobs/"+jobID+"/preview", nil)
		res.wantStatus(t, http.StatusOK, "미리보기 조회")

		preview, _ := res.JSON(t)["preview"].(map[string]any)
		if preview == nil {
			t.Fatalf("미리보기 칸이 없음: %s", truncate(string(res.Body), 400))
		}
		nodes, _ := preview["nodes"].([]any)
		if len(nodes) != 4 {
			t.Errorf("미리보기 노드 수 = %d, 기대 4 (본문: %s)", len(nodes), truncate(string(res.Body), 400))
		}
		edges, _ := preview["edges"].([]any)
		if len(edges) != 3 {
			t.Errorf("미리보기 간선 수 = %d, 기대 3 (본문: %s)", len(edges), truncate(string(res.Body), 400))
		}
		// 유형이 있어야 한다 — 고정 자료의 file_type이 노드 유형으로 들어갔는지.
		withType := 0
		for _, raw := range nodes {
			if s, _ := raw.(map[string]any)["type"].(string); s != "" {
				withType++
			}
		}
		if withType != len(nodes) {
			t.Errorf("유형이 있는 노드 = %d개, 전체 %d개 — file_type이 유형으로 안 들어갔는지 확인",
				withType, len(nodes))
		}
	})

	t.Run("04 커밋하면 그래프에 노드 4개·간선 3개가 들어간다", func(t *testing.T) {
		commit := env.client.post("/api/v1/ingest/jobs/"+jobID+"/commit", nil)
		commit.wantStatus(t, http.StatusNoContent, "저장소 커밋")

		// 다음 단계가 읽는다 — 통계의 노드·간선 수.
		stats := env.client.get("/api/v1/buckets/" + bucketID + "/stats")
		stats.wantStatus(t, http.StatusOK, "커밋 후 통계")
		g, _ := stats.JSON(t)["graph"].(map[string]any)
		if g == nil {
			t.Fatalf("통계에 graph 칸이 없음: %s", truncate(string(stats.Body), 300))
		}
		if got := num(t, g, "nodeCount"); got != 4 {
			t.Errorf("통계 노드 수 = %v, 기대 4", got)
		}
		if got := num(t, g, "relCount"); got != 3 {
			t.Errorf("통계 간선 수 = %v, 기대 3", got)
		}

		// 검색에서도 유형이 실려 있어야 한다 — 노드 유형이 저장됐다는 확인.
		search := env.client.get("/api/v1/search?q=게이트&confidence=all&limit=200")
		search.wantStatus(t, http.StatusOK, "커밋 후 검색")
		mine := filterByBucket(search.Arr(t, "items"), bucketID)
		if len(mine) == 0 {
			t.Fatalf("검색에 이 버킷 노드가 없음: %s", truncate(string(search.Body), 400))
		}
		withType := 0
		for _, it := range mine {
			if str(t, it, "type") != "" {
				withType++
			}
		}
		if withType == 0 {
			t.Errorf("검색된 노드에 유형이 없음: %v", mine)
		}
	})

	t.Run("05 같은 저장소를 다시 연결해도 노드가 4개 그대로다", func(t *testing.T) {
		// 같은 저장소를 다시 연결하고 커밋한다.
		res := env.client.post("/api/v1/buckets/"+bucketID+"/ingest/repos", map[string]any{
			"path": repoPath,
			"name": "demo-repo",
		})
		res.wantStatus(t, http.StatusAccepted, "저장소 재연결")
		jobID2 := str(t, res.JSON(t), "jobId")
		if jobID2 == "" {
			t.Fatal("재연결 응답에 jobId가 없음")
		}

		ready := waitFor(t, 60*time.Second, func() bool {
			r := env.client.get("/api/v1/ingest/jobs/" + jobID2)
			return r.Status == http.StatusOK && str(t, r.JSON(t), "state") == "preview_ready"
		})
		if !ready {
			t.Fatal("재인제스트 미리보기가 60초 안에 준비되지 않음")
		}
		commit := env.client.post("/api/v1/ingest/jobs/"+jobID2+"/commit", nil)
		commit.wantStatus(t, http.StatusNoContent, "재인제스트 커밋")

		// 노드 수는 그대로 4개 — ETL gid가 결정적이라 중복이 안 생긴다 (지시 43 D-35).
		stats := env.client.get("/api/v1/buckets/" + bucketID + "/stats")
		stats.wantStatus(t, http.StatusOK, "재인제스트 후 통계")
		g, _ := stats.JSON(t)["graph"].(map[string]any)
		if got := num(t, g, "nodeCount"); got != 4 {
			t.Errorf("재인제스트 후 노드 수 = %v, 기대 4 (중복 적재이면 8)", got)
		}
		if got := num(t, g, "relCount"); got != 3 {
			t.Errorf("재인제스트 후 간선 수 = %v, 기대 3", got)
		}
	})

	mergeE2ECalls(env)
	e2eCheckContract(t)
}
