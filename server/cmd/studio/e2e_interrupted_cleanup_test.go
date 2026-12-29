// 지시 115 D-101 — 서버 재시작으로 끊긴 인제스트 잡·백업 정리.
//
// 시나리오: 서버가 워커 실행 도중 죽으면 running·queued 행이 영원히 남는다.
// 기동 때(요청 받기 전) 이 행들을 failed로 바꾸고 사유를 적는다. 자동으로
// 다시 돌리지 않는다 — 단일 서버 프로세스 전제 (지시 115 D-101 5번).
//
// 시험: 기동 전에 심은 행이 기동 정리를 통과하는지 본다 (지시 115 할 일 2·5).
// 고치기 전에는 행이 그대로 남았다 — 한 줄씩 기록했고, 기대값으로 고쳤다.

package main

import (
	"context"
	"net/http"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
)

// cleanupEnv는 격리 스키마에 버킷·잡·백업 행을 심고 조립한다.
// 행은 조립(기동 정리) 전에 심는다 — 기동 전에 있던 행만 정리의 대상이다.
type cleanupEnv struct {
	pool      *pgxpool.Pool
	handler   http.Handler
	client    e2eClient
	calls     *e2eCallLog
	bucketID  string
	jobRun    string
	jobQueued string
	jobReady  string
	backupRun string
}

func newCleanupEnv(t *testing.T) *cleanupEnv {
	t.Helper()

	// 잡·백업 행을 먼저 심고 조립한다 — 조립(buildApp)의 기동 정리가
	// 이 행들을 failed로 바꾼다. 심는 시점이 먼저인 것이 핵심이다.
	paths, _ := e2eTempPaths(t)
	pool, _ := testdb.NewIsolatedWithName(t)

	env := &cleanupEnv{pool: pool}

	// 워크스페이스·버킷 행을 직접 넣는다 — 워크스페이스는 조립(기동)이 보장하지만
	// 이 시험은 조립 전에 심어야 하므로 인라인으로 둔다 (형식은 마이그레이션 CHECK 기준).
	if _, err := pool.Exec(context.Background(),
		`INSERT INTO workspace (id, name, integration_mode)
		 VALUES ('ws-01J0000000000000000000TEST', '정리 시험', 'logical')
		 ON CONFLICT (id) DO NOTHING`); err != nil {
		t.Fatalf("워크스페이스 심기 실패: %v", err)
	}
	var wsID string
	if err := pool.QueryRow(context.Background(),
		"SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Fatalf("워크스페이스 조회 실패: %v", err)
	}
	if err := pool.QueryRow(context.Background(),
		`INSERT INTO bucket (id, workspace_id, name, sort_order, state)
		 VALUES ('bkt-01J0000000000000000000TEST', $1, '정리 시험', 1, 'active')
		 RETURNING id`, wsID).Scan(&env.bucketID); err != nil {
		t.Fatalf("버킷 심기 실패: %v", err)
	}

	// 잡 3행: running·queued·preview_ready.
	env.jobRun = insertJobRow(t, pool, env.bucketID, "job-01J0000000000000000000RNV1", "running")
	env.jobQueued = insertJobRow(t, pool, env.bucketID, "job-01J0000000000000000000QVE1", "queued")
	env.jobReady = insertJobRow(t, pool, env.bucketID, "job-01J0000000000000000000RDY1", "preview_ready")

	// 백업 1행: running.
	env.backupRun = "bkp-01J0000000000000000000RNV1"
	if _, err := pool.Exec(context.Background(),
		`INSERT INTO backup (id, kind, path, state, created_at)
		 VALUES ($1, 'manual', $2, 'running', now())`,
		env.backupRun, "backups/"+env.backupRun); err != nil {
		t.Fatalf("백업 심기 실패: %v", err)
	}

	// 조립 — 기동 정리가 여기서 일어난다.
	app, err := buildApp(AppConfig{
		Pool:    pool,
		Log:     logging.New(),
		BaseCtx: context.Background(),
		Paths:   paths,
	})
	if err != nil {
		t.Fatalf("조립 실패: %v", err)
	}
	t.Cleanup(app.Cleanup)
	env.handler = app.Handler
	// DELETE 확인에는 세션이 필요하다 — 저장소 메서드로 세션 행을 만든다.
	token := e2eSession(t, pool)
	env.calls = &e2eCallLog{}
	env.client = e2eClient{t: t, handler: app.Handler, token: token, calls: env.calls}

	return env
}

func insertJobRow(t *testing.T, pool *pgxpool.Pool, bucketID, jobID, state string) string {
	t.Helper()
	if _, err := pool.Exec(context.Background(),
		`INSERT INTO ingest_job (id, bucket_id, kind, state, source_ref, queued_at)
		 VALUES ($1, $2, 'document', $3::job_state, '정리 시험', now())`,
		jobID, bucketID, state); err != nil {
		t.Fatalf("잡 심기 실패 (%s): %v", state, err)
	}
	return jobID
}

// TestInterruptedJobsCleanup은 지시 115 할 일 5의 기대값 시험이다.
// 고치기 전에는 전부 실패했다 (행이 그대로 남음 — 기록: 재시작 정리 전 항목별 한 줄).
// 고친 뒤(기동 정리)에는 아래 기대값을 모두 만족해야 한다.
func TestInterruptedJobsCleanup(t *testing.T) {
	env := newCleanupEnv(t)

	// 잡 상태 조회.
	for _, tc := range []struct{ name, jobID, want string }{
		{"running", env.jobRun, "failed"},
		{"queued", env.jobQueued, "failed"},
		{"preview_ready", env.jobReady, "preview_ready"},
	} {
		var state string
		if err := env.pool.QueryRow(context.Background(),
			"SELECT state::text FROM ingest_job WHERE id = $1", tc.jobID).Scan(&state); err != nil {
			t.Fatalf("%s 잡 조회 실패: %v", tc.name, err)
		}
		t.Logf("%s 잡 상태 = %s (기대 %s)", tc.name, state, tc.want)
		if state != tc.want {
			t.Errorf("%s 잡 상태 = %s, 기대 %s — 기동 정리가 이 행을 놓쳤다", tc.name, state, tc.want)
		}
	}

	// 알림 확인 — 실패한 잡 수만큼 있어야 한다 (실패한 잡 2개).
	var ntfCount int
	if err := env.pool.QueryRow(context.Background(),
		"SELECT count(*) FROM notification WHERE event_key LIKE 'ingest.failed:%'").Scan(&ntfCount); err != nil {
		t.Fatalf("알림 조회 실패: %v", err)
	}
	t.Logf("인제스트 실패 알림 수 = %d (기대 2)", ntfCount)
	if ntfCount != 2 {
		t.Errorf("알림 수 = %d, 기대 2 — 끊긴 잡마다 발행해야 한다 (결정 3)", ntfCount)
	}

	// 백업 상태 확인.
	var backupState string
	if err := env.pool.QueryRow(context.Background(),
		"SELECT state::text FROM backup WHERE id = $1", env.backupRun).Scan(&backupState); err != nil {
		t.Fatalf("백업 조회 실패: %v", err)
	}
	t.Logf("running 백업 상태 = %s (기대 failed)", backupState)
	if backupState != "failed" {
		t.Errorf("백업 상태 = %s, 기대 failed — 기동 정리가 이 행을 놓쳤다 (결정 2)", backupState)
	}

	// 정리 뒤 끊긴 백업을 DELETE로 지울 수 있어야 한다 (지금은 ErrStillRunning).
	del := env.client.postBody(http.MethodDelete, "/api/v1/backups/"+env.backupRun, "")
	if del.Status != http.StatusNoContent {
		t.Errorf("끊긴 백업 DELETE 상태 = %d, 기대 204 — failed가 되면 지워져야 한다", del.Status)
	}

	// 이 환경의 호출 기록(DELETE 포함)을 전역 모음에 합쳐 계약 검사가 보게 한다.
	e2eGlobalCalls.mu.Lock()
	e2eGlobalCalls.calls = append(e2eGlobalCalls.calls, env.calls.calls...)
	e2eGlobalCalls.mu.Unlock()

	// 정리로 바뀐 행의 단건·목록 응답이 오픈API 스키마 검사를 지난다 (할 일 5).
	token := e2eSession(t, env.pool)
	env.client.token = token
	bucketRes := env.client.get("/api/v1/buckets/" + env.bucketID + "/ingest/status")
	bucketRes.wantStatus(t, http.StatusOK, "버킷 인제스트 상태")
	jobRes := env.client.get("/api/v1/ingest/jobs/" + env.jobRun)
	jobRes.wantStatus(t, http.StatusOK, "잡 단건 조회")

	e2eGlobalCalls.mu.Lock()
	e2eGlobalCalls.calls = append(e2eGlobalCalls.calls, env.calls.calls...)
	e2eGlobalCalls.mu.Unlock()
	e2eCheckContract(t)
}

// TestInterruptedJobsCleanupTwice는 두 번째 기동에서 알림이 더 생기지 않는지 본다
// (지시 115 할 일 5) — 첫 기동이 행을 failed로 바꿨으므로 두 번째 기동에는
// 정리할 행이 없고 알림도 0건이다.
func TestInterruptedJobsCleanupTwice(t *testing.T) {
	env := newCleanupEnv(t)

	// 첫 기동 뒤 알림 수를 기억한다 (잡 2건 → 알림 2건).
	var firstCount int
	if err := env.pool.QueryRow(context.Background(),
		"SELECT count(*) FROM notification WHERE event_key LIKE 'ingest.failed:%'").Scan(&firstCount); err != nil {
		t.Fatalf("알림 조회 실패: %v", err)
	}
	if firstCount != 2 {
		t.Fatalf("첫 기동 알림 수 = %d, 기대 2", firstCount)
	}

	// 두 번째 기동 — 같은 풀로 조립을 새로 만든다 (기동 정리가 다시 돈다).
	paths, _ := e2eTempPaths(t)
	app, err := buildApp(AppConfig{
		Pool:    env.pool,
		Log:     logging.New(),
		BaseCtx: context.Background(),
		Paths:   paths,
	})
	if err != nil {
		t.Fatalf("두 번째 조립 실패: %v", err)
	}
	t.Cleanup(app.Cleanup)

	var secondCount int
	if err := env.pool.QueryRow(context.Background(),
		"SELECT count(*) FROM notification WHERE event_key LIKE 'ingest.failed:%'").Scan(&secondCount); err != nil {
		t.Fatalf("두 번째 기동 뒤 알림 조회 실패: %v", err)
	}
	if secondCount != firstCount {
		t.Errorf("두 번째 기동 뒤 알림 수 = %d, 첫 기부와 같은 %d여야 한다 — 이미 끝난 행에 알림이 또 가면 안 된다", secondCount, firstCount)
	}

	// preview_ready는 두 기동 뒤에도 그대로다.
	var state string
	if err := env.pool.QueryRow(context.Background(),
		"SELECT state::text FROM ingest_job WHERE id = $1", env.jobReady).Scan(&state); err != nil {
		t.Fatalf("잡 조회 실패: %v", err)
	}
	if state != "preview_ready" {
		t.Errorf("두 기동 뒤 preview_ready 잡 상태 = %s, 기대 preview_ready", state)
	}
}
