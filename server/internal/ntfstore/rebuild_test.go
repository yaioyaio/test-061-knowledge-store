// 알림 재구축 테스트 (지시 31 D-20, 지시 54 U1).
// 시나리오: 알림 테이블을 비운 뒤 재구축 → committed 잡 2·failed 잡 1·백업 2에 대해
// 5건 생성·등급 맞음 / 한 번 더 → 자기가 심은 원천 이벤트 키 기준 멱등(created 0) /
// 읽음 유지 / 보관 기간 경과 원천 skip.
// 로컬 PG 5433 — 접속 문자열은 보고·로그에 싣지 않는다.
// 격리(지시 54 U1): 재구축은 전체 테이블을 훑으므로 원천 ID를 패키지 고유 ULID로
// 매번 새로 만들고, 단언을 자기가 심은 원천 기준으로만 한다. 정리도 자기가 만든
// 행(버킷·잡·백업·알림)만 지운다 — 와일드카드 DELETE나 다른 패키지의 행에 손대지 않는다.

package ntfstore

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// 시드 ID — 테스트 실행마다 고유하게 만든다 (지시 54 U1: 고정 ID 금지, 패키지 접두어 유지).
type rebuildSeed struct {
	bucketID string
	job1     string // committed
	job2     string // committed
	jobFail  string // failed
	jobOld   string // committed, 보관 기간 경과
	bkpOK    string // succeeded
	bkpFail  string // failed
	bkpOld   string // succeeded, 보관 기간 경과
}

func newRebuildSeed() rebuildSeed {
	return rebuildSeed{
		bucketID: ulid.Prefix("bkt", ulid.New()),
		job1:     ulid.Prefix("job", ulid.New()),
		job2:     ulid.Prefix("job", ulid.New()),
		jobFail:  ulid.Prefix("job", ulid.New()),
		jobOld:   ulid.Prefix("job", ulid.New()),
		bkpOK:    ulid.Prefix("bkp", ulid.New()),
		bkpFail:  ulid.Prefix("bkp", ulid.New()),
		bkpOld:   ulid.Prefix("bkp", ulid.New()),
	}
}

// seedRebuildSource는 재구축 시드의 원천 행을 만들고 정리 함수를 등록한다.
// 지시 54 U1: 시드 ID는 매 실행마다 고유하고, 정리는 자기가 만든 행만 지운다.
// 인자는 *pgxpool.Pool — Exec가 pgconn.CommandTag를 반환하므로 구체 타입을 쓴다.
func seedRebuildSource(t *testing.T, pool *pgxpool.Pool) rebuildSeed {
	t.Helper()
	ctx := context.Background()
	s := newRebuildSeed()

	// 워크스페이스 확인 — 없으면 이 DB는 시드 대상이 아니다.
	if _, err := pool.Exec(ctx, "SELECT 1"); err != nil {
		t.Fatalf("DB 연결 확인 실패: %v", err)
	}

	// 버킷 (매 실행 고유 ID + 고유 이름 — 지시 55 V1: bucket_name_active
	// (workspace_id, name) WHERE state='active' 제약이 고정 이름을 막는다).
	seedExec(t, pool,
		`INSERT INTO bucket (id, workspace_id, name, sort_order)
		 SELECT $1, id, $2, 999 FROM workspace ORDER BY created_at ASC LIMIT 1`,
		s.bucketID, "알림 재구축 테스트 "+s.bucketID)

	// 인제스트 잡 3건 + 오래된 1건.
	seedExec(t, pool,
		`INSERT INTO ingest_job (id, bucket_id, kind, state, preview, error_detail, queued_at)
		 VALUES ($1, $2, 'document', 'committed',
		         $3, NULL, now() - interval '1 hour')`,
		s.job1, s.bucketID,
		`{"nodes":[{"gid":"ing:`+s.job1+`:XVECZXGJ","label":"노드A","type":"Concept","confidenceTag":"EXTRACTED","confidence":0.9,"source":"a.md"}]}`)
	seedExec(t, pool,
		`INSERT INTO ingest_job (id, bucket_id, kind, state, preview, error_detail, queued_at)
		 VALUES ($1, $2, 'document', 'committed',
		         $3, NULL, now() - interval '30 minute')`,
		s.job2, s.bucketID,
		`{"nodes":[{"gid":"ing:`+s.job2+`:XVECZXGJ","label":"노드B","type":"Concept","confidenceTag":"EXTRACTED","confidence":0.8,"source":"b.md"},
		          {"gid":"ing:`+s.job2+`Z:XVECZXGJ","label":"노드C","type":"Person","confidenceTag":"INFERRED","confidence":0.7,"source":"b.md"}]}`)
	seedExec(t, pool,
		`INSERT INTO ingest_job (id, bucket_id, kind, state, preview, error_detail, queued_at)
		 VALUES ($1, $2, 'document', 'failed', NULL, '워커 종료: 세그먼트 오류', now() - interval '10 minute')`,
		s.jobFail, s.bucketID)
	seedExec(t, pool,
		`INSERT INTO ingest_job (id, bucket_id, kind, state, preview, error_detail, queued_at)
		 VALUES ($1, $2, 'document', 'committed',
		         $3, NULL, now() - interval '60 days')`,
		s.jobOld, s.bucketID,
		`{"nodes":[{"gid":"ing:`+s.jobOld+`:XVECZXGJ","label":"구노드","type":"Concept","confidenceTag":"EXTRACTED","confidence":0.9,"source":"old.md"}]}`)

	// 백업 3건 (지시 55 V2: 경로도 매 실행 고유 — backup_path_unique 제약).
	seedExec(t, pool,
		`INSERT INTO backup (id, kind, path, state, created_at)
		 VALUES ($1, 'manual', $2, 'succeeded', now() - interval '5 minute')`,
		s.bkpOK, "/tmp/rebuild-ok-"+s.bkpOK[4:12]+".bkp")
	seedExec(t, pool,
		`INSERT INTO backup (id, kind, path, state, created_at)
		 VALUES ($1, 'manual', $2, 'failed', now() - interval '4 minute')`,
		s.bkpFail, "/tmp/rebuild-fail-"+s.bkpFail[4:12]+".bkp")
	seedExec(t, pool,
		`INSERT INTO backup (id, kind, path, state, created_at)
		 VALUES ($1, 'manual', $2, 'succeeded', now() - interval '60 days')`,
		s.bkpOld, "/tmp/rebuild-old-"+s.bkpOld[4:12]+".bkp")

	// 알림 전체 삭제 — 재구축 전 상태를 만들기 위해 (지시 테스트 요건).
	// 지시 54 U2: 자기가 심은 원천이 아니라 전체 알림을 비우므로, 이 삭제 자체가
	// '전체 훑기' 전제다 — 단언은 자기가 심은 원천 이벤트 키 기준으로만 한다.
	seedExec(t, pool, "DELETE FROM notification")

	t.Cleanup(func() {
		// 자기가 만든 행만 정리 — 와일드카드 지양, 다른 패키지의 행에 손대지 않는다.
		_, _ = pool.Exec(ctx, "DELETE FROM notification WHERE event_key = ANY($1)", []string{
			"ingest.committed:" + s.job1, "ingest.committed:" + s.job2,
			"ingest.failed:" + s.jobFail, "ingest.committed:" + s.jobOld,
			"backup.succeeded:" + s.bkpOK, "backup.failed:" + s.bkpFail,
			"backup.succeeded:" + s.bkpOld,
		})
		_, _ = pool.Exec(ctx, "DELETE FROM backup WHERE id = ANY($1)",
			[]string{s.bkpOK, s.bkpFail, s.bkpOld})
		_, _ = pool.Exec(ctx, "DELETE FROM ingest_job WHERE bucket_id = $1", s.bucketID)
		_, _ = pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", s.bucketID)
	})
	return s
}

// seedExec는 시드 INSERT를 실행한다 (오류는 치명적 — 시드 실패는 테스트 실패).
func seedExec(t *testing.T, pool *pgxpool.Pool, sql string, args ...any) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), sql, args...); err != nil {
		t.Fatalf("시드 실패: %v", err)
	}
}

// TestRebuildNotificationsOK는 원천 5건에 대해 알림 5건이 생성되고 등급이 맞는지 확인한다.
// 지시 54 U2: 단언은 자기가 심은 원천 이벤트 키 기준이다 (전체 스캔 개수에 의존하지 않음).
func TestRebuildNotificationsOK(t *testing.T) {
	store, pool := setup(t)
	s := seedRebuildSource(t, pool)
	ctx := context.Background()

	res, err := store.Rebuild(ctx)
	if err != nil {
		t.Fatalf("재구축 실패: %v", err)
	}

	// 자기가 심은 원천 5건(오래된 2건 제외)은 스캔·생성에 포함된다.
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
		{"ingest.committed:" + s.job1, "info"},
		{"ingest.committed:" + s.job2, "info"},
		{"ingest.failed:" + s.jobFail, "action-required"},
		{"backup.succeeded:" + s.bkpOK, "info"},
		{"backup.failed:" + s.bkpFail, "action-required"},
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
		"ingest.committed:"+s.jobOld, "backup.succeeded:"+s.bkpOld).Scan(&oldCount); err != nil {
		t.Fatalf("오래된 원천 알림 확인 실패: %v", err)
	}
	if oldCount != 0 {
		t.Errorf("보관 기간 경과 원천의 알림 수 = %d, 기대 0", oldCount)
	}
}

// TestRebuildNotificationsIdempotent는 두 번째 재구축에서 자기가 심은 원천에 대해
// 새로 만들지 않는지 확인한다 (지시 54 U2: 전체 created=0 대신 자기 키 기준 멱등).
func TestRebuildNotificationsIdempotent(t *testing.T) {
	store, pool := setup(t)
	s := seedRebuildSource(t, pool)
	ctx := context.Background()

	// 첫 재구축 — 자기가 심은 원천 5건(오래된 것 제외)은 생성된다.
	res1, err := store.Rebuild(ctx)
	if err != nil {
		t.Fatalf("재구축1 실패: %v", err)
	}
	if res1.Created < 5 {
		t.Errorf("첫 재구축 created = %d, 기대 최소 5", res1.Created)
	}

	// 두 번째 재구축 — 자기가 심은 원천은 전부 중복이라 새 알림을 만들지 않는다.
	if _, err := store.Rebuild(ctx); err != nil {
		t.Fatalf("재구축2 실패: %v", err)
	}
	// 자기가 심은 원천 이벤트 키의 알림은 5건 그대로(증가 없음) — 멱등.
	// 전체 스캔 동등성은 다른 테스트·개발 DB 원천에 취약하므로 검증하지 않는다.
	var fixedCount int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM notification WHERE event_key = ANY($1)`,
		[]string{
			"ingest.committed:" + s.job1, "ingest.committed:" + s.job2,
			"ingest.failed:" + s.jobFail,
			"backup.succeeded:" + s.bkpOK, "backup.failed:" + s.bkpFail,
		}).Scan(&fixedCount); err != nil {
		t.Fatalf("시드 알림 확인 실패: %v", err)
	}
	if fixedCount != 5 {
		t.Errorf("두 번째 재구축 뒤 시드 알림 수 = %d, 기대 5 (멱등 아님)", fixedCount)
	}
}

// TestRebuildNotificationsKeepsRead는 읽음 처리한 알림이 재구축 뒤에도 읽음인지 확인한다.
func TestRebuildNotificationsKeepsRead(t *testing.T) {
	store, pool := setup(t)
	s := seedRebuildSource(t, pool)
	ctx := context.Background()

	if _, err := store.Rebuild(ctx); err != nil {
		t.Fatalf("재구축 실패: %v", err)
	}

	// 읽음 처리.
	eventKey := "ingest.committed:" + s.job1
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
	s := seedRebuildSource(t, pool)
	ctx := context.Background()

	if _, err := store.Rebuild(ctx); err != nil {
		t.Fatalf("재구축 실패: %v", err)
	}

	// 오래된 원천(잡 1 + 백업 1)은 스캔 대상이 아니다 — 자기가 심은 오래된
	// 원천에 대한 알림은 어디에도 없다.
	var oldCount int
	for _, key := range []string{
		"ingest.committed:" + s.jobOld,
		"backup.succeeded:" + s.bkpOld,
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
