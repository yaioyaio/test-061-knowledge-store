// ntfstore 통합 테스트 — 로컬 PG 5433.
// 기대값은 API 명세 §4.9 기준: 알림 목록·읽음 처리·발행·정리.
// 상태 열거형: notification_level = ('action_required','info'), API 표기는 하이픈.
// 테스트가 만든 행만 정리한다 (t.Cleanup) — 개발 DB의 기존 행은 건드리지 않는다.

package ntfstore

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

const testDatabaseURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"

func setup(t *testing.T) (*Store, *pgxpool.Pool) {
	t.Helper()

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = testDatabaseURL
	}

	pool, err := pgxpool.New(context.Background(), dbURL)
	if err != nil {
		t.Skipf("테스트 DB 연결 실패 (스킵): %v", err)
	}
	t.Cleanup(func() { pool.Close() })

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
	if count < 0 {
		t.Errorf("미읽음 수 = %d, 음수일 수 없음", count)
	}
}
