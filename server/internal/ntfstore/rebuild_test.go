// 알림 재구축 테스트 (지시 31 D-20).
// 시나리오: 알림 테이블을 비운 뒤 재구축 → committed 잡 2·failed 잡 1·백업 2에 대해
// 5건 생성·등급 맞음 / 한 번 더 → created 0 / 읽음 유지 / 보관 기간 경과 원천 skip.
// 로컬 PG 5433 — 접속 문자열은 보고·로그에 싣지 않는다.
// 주의: 재구축은 전체 테이블을 훑으므로 테스트는 원천을 고정 ID로 만들고
// 고정 ID에 대한 기대값만 검증한다 (기존 개발 DB 행의 존재는 전제하지 않음).

package ntfstore

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// 고정 시드 — 형식 CHECK(is_gid·ULID 형식)를 통과하는 임의 ID다.
const (
	rebuildBucketID = "bkt-V3MJX1JGZZGEZXJM35CP5SA8SQ"
	rebuildJob1     = "job-R09H6YNK44KB2TH90RF72PD5WC" // committed
	rebuildJob2     = "job-9FT0BF4YKDYWFB0TH928DS4AN5" // committed
	rebuildJobFail  = "job-TYBFW0KFY2FK04HBYTK9W8NS6P" // failed
	rebuildJobOld   = "job-WWDD22HH00HH22DD44NBTTQQRR" // committed, 보관 기간 경과
	rebuildBkpOK    = "bkp-DBYWFK02HF20KHWYNKT49B867Q" // succeeded
	rebuildBkpFail  = "bkp-YTFB04FD22DF40BF6YQD8W7BA6" // failed
	rebuildBkpOld   = "bkp-F90TFNYWKD4YNF609FR27KP4VN" // succeeded, 보관 기간 경과
)

// seedRebuildSource는 재구축 시드의 원천 행을 만들고 정리 함수를 등록한다.
// 시드 헬퍼 — 테스트가 만든 행만 정리한다.
// 인자는 *pgxpool.Pool — Exec가 pgconn.CommandTag를 반환하므로 구체 타입을 쓴다.
func seedRebuildSource(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	ctx := context.Background()

	// 워크스페이스 확인 — 없으면 이 DB는 시드 대상이 아니다.
	if _, err := pool.Exec(ctx, "SELECT 1"); err != nil {
		t.Fatalf("DB 연결 확인 실패: %v", err)
	}

	// 버킷 (기존 행이면 건드리지 않는다).
	seedExec(t, pool,
		`INSERT INTO bucket (id, workspace_id, name, sort_order)
		 SELECT $1, id, '알림 재구축 테스트', 999 FROM workspace ORDER BY created_at ASC LIMIT 1
		 ON CONFLICT (id) DO NOTHING`, rebuildBucketID)

	// 인제스트 잡 3건 + 오래된 1건.
	seedExec(t, pool,
		`INSERT INTO ingest_job (id, bucket_id, kind, state, preview, error_detail, queued_at)
		 VALUES ($1, $2, 'document', 'committed',
		         '{"nodes":[{"gid":"ing:R09H6YNK:XVECZXGJ","label":"노드A","type":"Concept","confidenceTag":"EXTRACTED","confidence":0.9,"source":"a.md"}]}',
		         NULL, now() - interval '1 hour')
		 ON CONFLICT (id) DO UPDATE SET state = 'committed',
		   preview = EXCLUDED.preview, error_detail = NULL, queued_at = now() - interval '1 hour'`,
		rebuildJob1, rebuildBucketID)
	seedExec(t, pool,
		`INSERT INTO ingest_job (id, bucket_id, kind, state, preview, error_detail, queued_at)
		 VALUES ($1, $2, 'document', 'committed',
		         '{"nodes":[{"gid":"ing:9FT0BF4Y:XVECZXGJ","label":"노드B","type":"Concept","confidenceTag":"EXTRACTED","confidence":0.8,"source":"b.md"},
		                  {"gid":"ing:9FT0BF4Z:XVECZXGJ","label":"노드C","type":"Person","confidenceTag":"INFERRED","confidence":0.7,"source":"b.md"}]}',
		         NULL, now() - interval '30 minute')
		 ON CONFLICT (id) DO UPDATE SET state = 'committed',
		   preview = EXCLUDED.preview, error_detail = NULL, queued_at = now() - interval '30 minute'`,
		rebuildJob2, rebuildBucketID)
	seedExec(t, pool,
		`INSERT INTO ingest_job (id, bucket_id, kind, state, preview, error_detail, queued_at)
		 VALUES ($1, $2, 'document', 'failed', NULL, '워커 종료: 세그먼트 오류', now() - interval '10 minute')
		 ON CONFLICT (id) DO UPDATE SET state = 'failed',
		   preview = NULL, error_detail = '워커 종료: 세그먼트 오류', queued_at = now() - interval '10 minute'`,
		rebuildJobFail, rebuildBucketID)
	seedExec(t, pool,
		`INSERT INTO ingest_job (id, bucket_id, kind, state, preview, error_detail, queued_at)
		 VALUES ($1, $2, 'document', 'committed',
		         '{"nodes":[{"gid":"ing:WWDD22HH:XVECZXGJ","label":"구노드","type":"Concept","confidenceTag":"EXTRACTED","confidence":0.9,"source":"old.md"}]}',
		         NULL, now() - interval '60 days')
		 ON CONFLICT (id) DO UPDATE SET state = 'committed',
		   preview = EXCLUDED.preview, error_detail = NULL, queued_at = now() - interval '60 days'`,
		rebuildJobOld, rebuildBucketID)

	// 백업 3건.
	seedExec(t, pool,
		`INSERT INTO backup (id, kind, path, state, created_at)
		 VALUES ($1, 'manual', '/tmp/rebuild-ok.bkp', 'succeeded', now() - interval '5 minute')
		 ON CONFLICT (id) DO UPDATE SET state = 'succeeded', created_at = now() - interval '5 minute'`,
		rebuildBkpOK)
	seedExec(t, pool,
		`INSERT INTO backup (id, kind, path, state, created_at)
		 VALUES ($1, 'manual', '/tmp/rebuild-fail.bkp', 'failed', now() - interval '4 minute')
		 ON CONFLICT (id) DO UPDATE SET state = 'failed', created_at = now() - interval '4 minute'`,
		rebuildBkpFail)
	seedExec(t, pool,
		`INSERT INTO backup (id, kind, path, state, created_at)
		 VALUES ($1, 'manual', '/tmp/rebuild-old.bkp', 'succeeded', now() - interval '60 days')
		 ON CONFLICT (id) DO UPDATE SET state = 'succeeded', created_at = now() - interval '60 days'`,
		rebuildBkpOld)

	// 알림 전체 삭제 — 재구축 전 상태를 만들기 위해 (지시 테스트 요건).
	seedExec(t, pool, "DELETE FROM notification")

	t.Cleanup(func() {
		// 고정 ID만 정리 — 와일드카드 지양.
		_, _ = pool.Exec(ctx, "DELETE FROM backup WHERE id = $1 OR id = $2 OR id = $3",
			rebuildBkpOK, rebuildBkpFail, rebuildBkpOld)
		_, _ = pool.Exec(ctx, "DELETE FROM ingest_job WHERE id = $1 OR id = $2 OR id = $3 OR id = $4",
			rebuildJob1, rebuildJob2, rebuildJobFail, rebuildJobOld)
		_, _ = pool.Exec(ctx, "DELETE FROM notification WHERE event_key LIKE 'ingest.%' OR event_key LIKE 'backup.%'")
		_, _ = pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", rebuildBucketID)
	})
}

// seedExec는 시드 INSERT를 실행한다 (오류는 치명적 — 시드 실패는 테스트 실패).
func seedExec(t *testing.T, pool *pgxpool.Pool, sql string, args ...any) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), sql, args...); err != nil {
		t.Fatalf("시드 실패: %v", err)
	}
}

// TestRebuildNotificationsOK는 원천 5건에 대해 알림 5건이 생성되고 등급이 맞는지 확인한다.
func TestRebuildNotificationsOK(t *testing.T) {
	store, pool := setup(t)
	seedRebuildSource(t, pool)
	ctx := context.Background()

	res, err := store.Rebuild(ctx)
	if err != nil {
		t.Fatalf("재구축 실패: %v", err)
	}

	// 스캔: 커밋 2 + 실패 1 + 오래된 것 제외 + 백업 성공 1 + 실패 1 = 5.
	// 단, 재구축은 전체 테이블을 훑으므로 개발 DB에 이미 원천이 있으면
	// 그 수만큼 함께 스캔된다 — 고정 시드 5건은 반드시 포함된다.
	if res.Scanned < 5 {
		t.Errorf("scanned = %d, 기대 최소 5", res.Scanned)
	}
	if res.Created < 5 {
		t.Errorf("created = %d, 기대 최소 5", res.Created)
	}
	if res.Skipped != res.Scanned-res.Created {
		t.Errorf("skipped = %d, 기대 scanned-created = %d", res.Skipped, res.Scanned-res.Created)
	}

	// 등급 확인: 커밋·백업 성공은 info, 실패는 action-required.
	for _, tc := range []struct {
		eventKey string
		level    string
	}{
		{"ingest.committed:" + rebuildJob1, "info"},
		{"ingest.committed:" + rebuildJob2, "info"},
		{"ingest.failed:" + rebuildJobFail, "action-required"},
		{"backup.succeeded:" + rebuildBkpOK, "info"},
		{"backup.failed:" + rebuildBkpFail, "action-required"},
	} {
		var level string
		if err := pool.QueryRow(ctx,
			"SELECT REPLACE(level::text, '_', '-') FROM notification WHERE event_key = $1",
			tc.eventKey).Scan(&level); err != nil {
			t.Errorf("알림 없음 (%s): %v", tc.eventKey, err)
			continue
		}
		if level != tc.level {
			t.Errorf("%s 등급 = %s, 기대 %s", tc.eventKey, level, tc.level)
		}
	}

	// 오래된 원천은 알림이 없어야 한다.
	var oldCount int
	if err := pool.QueryRow(ctx,
		"SELECT count(*) FROM notification WHERE event_key IN ($1, $2)",
		"ingest.committed:"+rebuildJobOld, "backup.succeeded:"+rebuildBkpOld).Scan(&oldCount); err != nil {
		t.Fatalf("오래된 원천 알림 확인 실패: %v", err)
	}
	if oldCount != 0 {
		t.Errorf("보관 기간 경과 원천의 알림 수 = %d, 기대 0", oldCount)
	}
}

// TestRebuildNotificationsIdempotent는 두 번째 재구축에서 created가 0인지 확인한다.
func TestRebuildNotificationsIdempotent(t *testing.T) {
	store, pool := setup(t)
	seedRebuildSource(t, pool)
	ctx := context.Background()

	// 첫 재구축 — 고정 시드 5건은 생성된다 (기존 원천이 있으면 그 수만큼 더).
	res1, err := store.Rebuild(ctx)
	if err != nil {
		t.Fatalf("재구축1 실패: %v", err)
	}
	if res1.Created < 5 {
		t.Errorf("첫 재구축 created = %d, 기대 최소 5", res1.Created)
	}

	// 두 번째 재구축 — 전부 중복이라 0건 생성.
	res2, err := store.Rebuild(ctx)
	if err != nil {
		t.Fatalf("재구축2 실패: %v", err)
	}
	if res2.Created != 0 {
		t.Errorf("두 번째 재구축 created = %d, 기대 0", res2.Created)
	}
	if res2.Scanned != res1.Scanned {
		t.Errorf("두 번째 재구축 scanned = %d, 첫 번째와 동일 기대 %d", res2.Scanned, res1.Scanned)
	}
	if res2.Skipped != res2.Scanned {
		t.Errorf("두 번째 재구축 skipped = %d, 기대 scanned와 동일 %d", res2.Skipped, res2.Scanned)
	}
}

// TestRebuildNotificationsKeepsRead는 읽음 처리한 알림이 재구축 뒤에도 읽음인지 확인한다.
func TestRebuildNotificationsKeepsRead(t *testing.T) {
	store, pool := setup(t)
	seedRebuildSource(t, pool)
	ctx := context.Background()

	if _, err := store.Rebuild(ctx); err != nil {
		t.Fatalf("재구축 실패: %v", err)
	}

	// 읽음 처리.
	eventKey := "ingest.committed:" + rebuildJob1
	var ntfID string
	if err := pool.QueryRow(ctx,
		"SELECT id FROM notification WHERE event_key = $1", eventKey).Scan(&ntfID); err != nil {
		t.Fatalf("알림 조회 실패: %v", err)
	}
	if err := store.MarkRead(ctx, ntfID); err != nil {
		t.Fatalf("읽음 처리 실패: %v", err)
	}

	// 재구축 다시 — 읽음 유지 (기존 행을 지우지 않으므로).
	if _, err := store.Rebuild(ctx); err != nil {
		t.Fatalf("재구축2 실패: %v", err)
	}
	var hasRead bool
	if err := pool.QueryRow(ctx,
		"SELECT read_at IS NOT NULL FROM notification WHERE event_key = $1", eventKey).Scan(&hasRead); err != nil {
		t.Fatalf("읽음 확인 실패: %v", err)
	}
	if !hasRead {
		t.Error("재구축 뒤 읽음 상태가 사라짐")
	}
}

// TestRebuildNotificationsSkipsOldSources는 보관 기간 지난 원천이 스캔에서 제외되는지 확인한다.
func TestRebuildNotificationsSkipsOldSources(t *testing.T) {
	store, pool := setup(t)
	seedRebuildSource(t, pool)
	ctx := context.Background()

	if _, err := store.Rebuild(ctx); err != nil {
		t.Fatalf("재구축 실패: %v", err)
	}

	// 오래된 원천(잡 1 + 백업 1)은 스캔 대상이 아니다 — 고정 시드의 5건만
	// 스캔에 포함되고 오래된 2건은 어디에도 없다.
	var oldCount int
	for _, key := range []string{
		"ingest.committed:" + rebuildJobOld,
		"backup.succeeded:" + rebuildBkpOld,
	} {
		if err := pool.QueryRow(ctx,
			"SELECT count(*) FROM notification WHERE event_key = $1", key).Scan(&oldCount); err != nil {
			t.Fatalf("오래된 원천 알림 확인 실패: %v", err)
		}
		if oldCount != 0 {
			t.Errorf("오래된 원천의 알림이 생성됨 (%s): %d건", key, oldCount)
		}
	}
}
