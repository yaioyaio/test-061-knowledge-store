package storesvc

import (
	"context"
	"os"
	"syscall"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// TestValidState는 상태 문자열 검증을 검증한다.
func TestValidState(t *testing.T) {
	valid := []string{StateRunning, StateStopped, StateArchived, StateError}
	for _, s := range valid {
		if !validState(s) {
			t.Errorf("유효한 상태 거부: %s", s)
		}
	}

	invalid := []string{"", "RUNNING", "running ", "dead", "unknown"}
	for _, s := range invalid {
		if validState(s) {
			t.Errorf("유효하지 않은 상태 수용: %q", s)
		}
	}
}

// TestHasPrefix는 접두사 확인 헬퍼를 검증한다.
func TestHasPrefix(t *testing.T) {
	if !hasPrefix("hello world", "hello") {
		t.Error("접두사 미확인")
	}
	if hasPrefix("hello", "world") {
		t.Error("잘못된 접두사 확인")
	}
}

// TestNewDefaults는 기본값을 검증한다.
func TestNewDefaults(t *testing.T) {
	svc := New(nil, "", "")

	if svc.storeDir != "stores" {
		t.Errorf("기본 storeDir = %q, 기대 \"stores\"", svc.storeDir)
	}
	if svc.relateBin != "relate" {
		t.Errorf("기본 relateBin = %q, 기대 \"relate\"", svc.relateBin)
	}
}

// TestNewWithValues는 명시값을 검증한다.
func TestNewWithValues(t *testing.T) {
	svc := New(nil, "/custom/stores", "/usr/bin/relate")

	if svc.storeDir != "/custom/stores" {
		t.Errorf("storeDir = %q", svc.storeDir)
	}
	if svc.relateBin != "/usr/bin/relate" {
		t.Errorf("relateBin = %q", svc.relateBin)
	}
}

// TestAssumeRunningPID는 현재 프로세스 PID를 반환하는지 검증한다.
func TestAssumeRunningPID(t *testing.T) {
	svc := New(nil, "", "")
	pid := svc.assumeRunningPID()

	if pid <= 0 {
		t.Errorf("PID = %d, 양수 기대", pid)
	}
}

// T7: 스토어 중지 안전장치 테스트 (지시 18-7, 지시 19).
// 기록 PID가 현재 프로세스일 때 Stop이 신호를 보내지 않음 — killFn 주입으로 호출 횟수 확인.
// PID 0·음수도 동일. 테스트 DB가 없으면 스킵한다.

// T7: 스토어 중지 안전장치 테스트 (지시 18-7, 지시 19).
// 기록 PID가 현재 프로세스일 때 Stop이 신호를 보내지 않음 — killFn 주입으로 호출 횟수 확인.
// PID 0·음수도 동일. 테스트 DB가 없으면 스킵한다.
func TestStopSafetyGuard(t *testing.T) {
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"
	}
	pool, err := pgxpool.New(context.Background(), dbURL)
	if err != nil {
		t.Skipf("테스트 DB 연결 실패 (스킵): %v", err)
	}
	t.Cleanup(func() { pool.Close() })

	ctx := context.Background()

	// 테스트용 버킷 + 스토어 행 생성
	bucketID := "bkt-STP7NS73500000000000000000"
	var wsID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}
	pool.Exec(ctx, "DELETE FROM bucket_store WHERE bucket_id = $1", bucketID)
	pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", bucketID)
	if _, err := pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, sort_order) VALUES ($1, $2, 'T7 테스트', 902)",
		bucketID, wsID); err != nil {
		t.Fatalf("버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM bucket_store WHERE bucket_id = $1", bucketID)
		pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bucketID)
	})

	cases := []struct {
		name string
		pid  int
	}{
		{"현재 프로세스 PID", syscall.Getpid()},
		{"PID 0", 0},
		{"PID 음수", -1},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			// running 상태 + 기록 PID
			_, err := pool.Exec(ctx,
				`INSERT INTO bucket_store (bucket_id, store_path, state, pid)
				 VALUES ($1, $2, 'running', $3)
				 ON CONFLICT (bucket_id) DO UPDATE SET state = 'running', pid = $3`,
				bucketID, "stores/"+bucketID+".rl", tc.pid)
			if err != nil {
				t.Fatalf("스토어 행 생성 실패: %v", err)
			}

			// killFn 주입 — 호출 기록
			killCalls := 0
			svc := New(pool, "stores", "relate")
			svc.killFn = func(pid int, sig syscall.Signal) error {
				killCalls++
				return nil
			}

			if _, err := svc.Stop(ctx, bucketID); err != nil {
				t.Fatalf("Stop 실패: %v", err)
			}

			if killCalls != 0 {
				t.Errorf("kill 호출 횟수 = %d, 기대 0 (PID %d)", killCalls, tc.pid)
			}

			// 상태가 stopped로 전이됐는지
			var state string
			pool.QueryRow(ctx, "SELECT state::text FROM bucket_store WHERE bucket_id = $1", bucketID).Scan(&state)
			if state != "stopped" {
				t.Errorf("상태 = %s, 기대 stopped", state)
			}
		})
	}
}
