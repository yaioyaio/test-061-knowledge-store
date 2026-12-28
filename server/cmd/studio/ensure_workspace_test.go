// 지시 88 D-74 (나) — 워크스페이스 행 보장 함수(ensureWorkspace)의 단위 테스트.
//
// 격리 스키마로 검증한다 (지시 87 규칙 — 전역 상태 변경은 격리 스키마에서만).
// 네 경우를 확인한다: 빈 스키마에서 1행 생성, 다시 호출 시 그대로, 이름 변경 후
// 호출 시 이름 불변, 8개 고루틴 동시 호출 시 1행.
package main

import (
	"context"
	"sync"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
)

// TestEnsureWorkspace는 워크스페이스 행 보장의 네 경로를 확인한다.
func TestEnsureWorkspace(t *testing.T) {
	ctx := context.Background()

	// 새 격리 스키마에 마이그레이션만 적용한 빈 상태에서 시작한다 (서버 조립 없이 풀만).
	// 이 테스트의 주장은 보장 함수의 동작이므로 조립 경로는 필요 없다.
	// 워크스페이스 행을 심지 않는 것이 공용 도우미의 동작이라 이 테스트에 맞는다.
	migPool := testdb.NewIsolated(t)

	// 조립 전에 행이 없는지 확인.
	var before int
	if err := migPool.QueryRow(ctx, "SELECT count(*) FROM workspace").Scan(&before); err != nil {
		t.Fatalf("워크스페이스 행 수 조회 실패: %v", err)
	}
	if before != 0 {
		t.Fatalf("초기 워크스페이스 행 수 = %d, 기대 0", before)
	}

	// ① 빈 스키마에서 호출하면 1행이 생긴다.
	log := newTestLogger()
	if err := ensureWorkspace(ctx, migPool, log); err != nil {
		t.Fatalf("보장 호출 실패: %v", err)
	}
	var id1, name1 string
	if err := migPool.QueryRow(ctx,
		"SELECT id, name FROM workspace LIMIT 1").Scan(&id1, &name1); err != nil {
		t.Fatalf("행 조회 실패: %v", err)
	}
	if name1 != "기본 워크스페이스" {
		t.Errorf("생성된 이름 = %q, 기대 '기본 워크스페이스'", name1)
	}
	var count1 int
	if err := migPool.QueryRow(ctx, "SELECT count(*) FROM workspace").Scan(&count1); err != nil {
		t.Fatalf("행 수 조회 실패: %v", err)
	}
	if count1 != 1 {
		t.Fatalf("첫 호출 후 행 수 = %d, 기대 1", count1)
	}

	// ② 다시 호출하면 그대로 1행·id 불변.
	if err := ensureWorkspace(ctx, migPool, log); err != nil {
		t.Fatalf("재호장 호출 실패: %v", err)
	}
	var id2 string
	if err := migPool.QueryRow(ctx, "SELECT id FROM workspace LIMIT 1").Scan(&id2); err != nil {
		t.Fatalf("행 재조회 실패: %v", err)
	}
	if id2 != id1 {
		t.Errorf("재호장 후 id = %q, 최초 %q와 다름", id2, id1)
	}
	var count2 int
	if err := migPool.QueryRow(ctx, "SELECT count(*) FROM workspace").Scan(&count2); err != nil {
		t.Fatalf("행 수 재조회 실패: %v", err)
	}
	if count2 != 1 {
		t.Fatalf("재호장 후 행 수 = %d, 기대 1", count2)
	}

	// ③ 이름을 바꾼 뒤 호출하면 이름이 불변이다 (기존 값 보호).
	if _, err := migPool.Exec(ctx, "UPDATE workspace SET name = '사용자가 바꾼 이름' WHERE id = $1", id1); err != nil {
		t.Fatalf("이름 변경 실패: %v", err)
	}
	if err := ensureWorkspace(ctx, migPool, log); err != nil {
		t.Fatalf("이름 변경 후 호출 실패: %v", err)
	}
	var name3 string
	if err := migPool.QueryRow(ctx, "SELECT name FROM workspace LIMIT 1").Scan(&name3); err != nil {
		t.Fatalf("이름 재조회 실패: %v", err)
	}
	if name3 != "사용자가 바꾼 이름" {
		t.Errorf("호장 후 이름 = %q, 기대 '사용자가 바꾼 이름' (기존 값 보호)", name3)
	}

	// ④ 8개 고루틴으로 동시에 호출해도 1행.
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_ = ensureWorkspace(ctx, migPool, log)
		}()
	}
	wg.Wait()
	var count4 int
	if err := migPool.QueryRow(ctx, "SELECT count(*) FROM workspace").Scan(&count4); err != nil {
		t.Fatalf("동시 호출 후 행 수 조회 실패: %v", err)
	}
	if count4 != 1 {
		t.Errorf("동시 8호장 후 행 수 = %d, 기대 1", count4)
	}
}

// newTestLogger는 로거를 만든다 (ensureWorkspace의 로그 인자용).
func newTestLogger() *logging.Logger {
	return logging.New()
}
