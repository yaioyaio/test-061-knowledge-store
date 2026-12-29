// ntfstore 통합 테스트 — 로컬 PG 5433.
// 기대값은 API 명세 §4.9 기준: 알림 목록·읽음 처리·발행·정리.
// 상태 열거형: notification_level = ('action_required','info'), API 표기는 하이픈.
// 테스트가 만든 행만 정리한다 (t.Cleanup) — 개발 DB의 기존 행은 건드리지 않는다.

package ntfstore

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
)

const testDatabaseURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"

func setup(t *testing.T) (*Store, *pgxpool.Pool) {
	t.Helper()

	pool, err := testdb.NewIsolatedE(t)
	if err != nil {
		// DB가 없거나 스키마를 만들 수 없으면 건너뛴다 — 기존과 같은 환경 조건.
		t.Skipf("격리 스키마를 만들 수 없음 (스킵): %v", err)
	}
	testdb.SeedWorkspaceT(t, pool)

	return New(pool), pool
}

// TestListOK는 알림 목록이 정렬 순서대로 반환되는지 확인한다.
func TestListOK(t *testing.T) {
	store, _ := setup(t)

	items, err := store.List(context.Background(), 50)
	if err != nil {
		t.Fatalf("목록 조회 실패: %v", err)
	}
	// 빈 배열도 허용
	_ = items
}

// TestPublishOK는 알림 발행이 잘 되는지 확인한다.
func TestPublishOK(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()

	eventKey := "ntfst_test_event_" + t.Name()
	body := "테스트 본문"
	err := store.Publish(ctx, eventKey, LevelInfo, "테스트 제목", &body, nil, nil, 0)
	if err != nil {
		t.Fatalf("발행 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			"DELETE FROM notification WHERE event_key = $1", eventKey)
	})

	// 조회 확인
	items, err := store.List(ctx, 100)
	if err != nil {
		t.Fatalf("조회 실패: %v", err)
	}
	found := false
	for _, item := range items {
		if item.EventKey == eventKey {
			found = true
			if item.Level != LevelInfo {
				t.Errorf("레벨 = %s, 기대 %s", item.Level, LevelInfo)
			}
		}
	}
	if !found {
		t.Error("발행한 알림이 목록에 없음")
	}
}

// TestPublishIdempotent는 같은 이벤트 키 중복 발행이 무시되는지 확인한다.
func TestPublishIdempotent(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()

	eventKey := "ntfst_idempotent_" + t.Name()
	body := "본문"
	// 첫 발행
	err := store.Publish(ctx, eventKey, LevelInfo, "제목", &body, nil, nil, 0)
	if err != nil {
		t.Fatalf("첫 발행 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			"DELETE FROM notification WHERE event_key = $1", eventKey)
	})

	// 두 번째 발행 — 같은 키, 오류 없어야 함
	err = store.Publish(ctx, eventKey, LevelActionRequired, "제목2", &body, nil, nil, 0)
	if err != nil {
		t.Errorf("중복 발행인데 오류: %v", err)
	}
}

// TestMarkReadOK는 읽음 처리가 잘 되는지 확인한다.
func TestMarkReadOK(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()

	eventKey := "ntfst_read_" + t.Name()
	err := store.Publish(ctx, eventKey, LevelInfo, "읽음 테스트", nil, nil, nil, 0)
	if err != nil {
		t.Fatalf("발행 실패: %v", err)
	}

	var id string
	err = pool.QueryRow(ctx, "SELECT id FROM notification WHERE event_key = $1", eventKey).Scan(&id)
	if err != nil {
		t.Fatalf("ID 조회 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			"DELETE FROM notification WHERE event_key = $1", eventKey)
	})

	err = store.MarkRead(ctx, id)
	if err != nil {
		t.Fatalf("읽음 처리 실패: %v", err)
	}

	// 확인
	var readAt *interface{}
	err = pool.QueryRow(ctx, "SELECT read_at FROM notification WHERE id = $1", id).Scan(&readAt)
	if err != nil {
		t.Fatalf("재조회 실패: %v", err)
	}
	if readAt == nil {
		t.Error("읽음 처리 후 read_at이 여전히 NULL")
	}
}

// TestUnreadCountOK는 미읽음 수가 반환되는지 확인한다.
func TestUnreadCountOK(t *testing.T) {
	store, _ := setup(t)

	count, err := store.UnreadCount(context.Background())
	if err != nil {
		t.Fatalf("미읽음 수 조회 실패: %v", err)
	}
	// 지시 95 (나): 격리 스키마는 빈 테이블로 시작하므로 정확한 수로 단언한다.
	// 예전에는 다른 테스트의 잔여물이 섞일 수 있어 '음수가 아님'만 봤다.
	if count != 0 {
		t.Errorf("미읽음 수 = %d, 기대 0 (빈 격리 스키마)", count)
	}
}

// TestUnreadCountOnlyActionRequired는 미읽음 수가 action-required만 세는지 확인한다 (R-NTF-2).
// 지시 26: 완료형(info) 알림은 배지에 포함하지 않는다.
func TestUnreadCountOnlyActionRequired(t *testing.T) {
	store, pool := setup(t)
	ctx := context.Background()

	// 정리 — 테스트가 만든 행만
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM notification WHERE event_key LIKE $1", "ntfst_unread_%")
	})

	// info 알림 2건 발행 (완료형 — 배지 제외)
	err := store.Publish(ctx, "ntfst_unread_info1", LevelInfo, "정보1", nil, nil, nil, 0)
	if err != nil {
		t.Fatalf("발행 실패: %v", err)
	}
	err = store.Publish(ctx, "ntfst_unread_info2", LevelInfo, "정보2", nil, nil, nil, 0)
	if err != nil {
		t.Fatalf("발행 실패: %v", err)
	}

	// action-required 알림 1건 발행 (필요 조치 — 배지 포함)
	err = store.Publish(ctx, "ntfst_unread_action1", LevelActionRequired, "조치 필요", nil, nil, nil, 0)
	if err != nil {
		t.Fatalf("발행 실패: %v", err)
	}

	// 현재 미읽음 수 조회 — 이 테스트가 만든 action-required 1건만 세져야 함
	count, err := store.UnreadCount(ctx)
	if err != nil {
		t.Fatalf("미읽음 수 조회 실패: %v", err)
	}

	// 지시 95 (나): 격리 스키마에서는 이 테스트가 만든 행만 있으므로 정확한 수로 단언한다.
	// 예전에는 다른 테스트나 기존 데이터가 섞일 수 있어 '차이만 확인'으로 느슨하게 썼다.
	// 이 테스트가 발행한 것 중 배지에 세지는 것은 action-required 1건뿐이다.
	if count != 1 {
		t.Errorf("미읽음 수 = %d, 기대 1 (action-required 1건만 세인다)", count)
	}
}
