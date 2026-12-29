// Package ntfstore는 알림의 영속화를 담당한다.
// 테이블: notification — DB 스키마 §4
// 규격: API 명세 §4.9 (알림 6종), R-NTF-1~4
// 알림은 파생물 (R-NTF-3) — 유실되면 재구축으로 복원.
package ntfstore

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/ntfevent"
	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// 오류 정의.
var (
	// ErrNotFound는 알림이 없을 때.
	ErrNotFound = errors.New("ntfstore: 알림 없음")
)

// Level 상수 — notification_level 열거형과 동일.
// 주의: API 응답은 하이픈(action-required), DB 열거형은 언더스코프(action_required).
// 매핑은 스토어 계층에서 수행한다 (문서 §4.9 R-NTF-2 기준).
const (
	LevelActionRequired = "action-required" // API 표기
	LevelInfo           = "info"

	levelActionRequiredDB = "action_required" // DB 열거형
)

// Notification은 알림 도메인 모델이다.
type Notification struct {
	ID           string
	EventKey     string
	Level        string
	Title        string
	Body         *string
	TargetScreen *string
	TargetParams []byte
	ReadAt       *time.Time
	CreatedAt    time.Time
	ExpiresAt    *time.Time
}

// Store는 PostgreSQL 접근을 캡슐화한다.
type Store struct {
	pool *pgxpool.Pool
}

// New는 연결 풀을 받아 스토어를 만든다.
func New(pool *pgxpool.Pool) *Store {
	return &Store{pool: pool}
}

// List는 알림 목록을 반환한다 (GET /notifications).
// 미읽음 우선, 최신순.
//
// 쪽 나누기는 커서 기반이다 (명세 2.3절, 지시 96 D-82). 정렬 순서는 예전과
// 같게 유지하고(read_at NULLS FIRST, created_at DESC), 정렬 키가 유일하지
// 않으므로 식별자(id)를 결정 키로 덧붙인다 — 같은 시각의 행이 쪽 경계에서
// 빠지거나 겹치지 않는다.
//
// p가 정한 건수보다 한 건 더 읽는다: 넘친 것이 있으면 다음 쪽이 있다는 뜻이고
// (hasMore), 그 경우 마지막 행의 정렬 키로 다음 쪽 커서를 만든다.
// 더 없으면 커서는 없이 끝낸다.
func (s *Store) List(ctx context.Context, limit int) ([]Notification, error) {
	items, _, _, err := s.ListPaged(ctx, limit, "")
	return items, err
}

// ListPaged는 커서를 함께 받아 한 쪽을 돌려준다.
//
// 돌려주는 것은 (행들, 다음 쪽 커서, 다음 쪽이 있음, 오류)다.
// 행은 정한 건수까지 잘라서 돌려주고, 초과분은 "더 있음" 판정에만 쓴다.
func (s *Store) ListPaged(ctx context.Context, limit int, cursor string) ([]Notification, string, bool, error) {
	if limit <= 0 || limit > pagination.MaxLimit {
		limit = pagination.DefaultLimit
	}

	keys := []pagination.Key{
		{Column: "read_at", Nullable: true, NullsFirst: true},
		{Column: "created_at", Desc: true, Cast: "timestamptz"},
		{Column: "id"},
	}
	// 커서를 읽을 수 없으면 첫 쪽으로 본다 — 호출자가 이미 400으로 걸러낸다.
	limitForPage := limit
	if limitForPage > pagination.MaxLimit {
		limitForPage = pagination.MaxLimit
	}
	page, err := pagination.ParseCursorWithLimit(cursor, limitForPage, keys)
	if err != nil {
		return nil, "", false, err
	}

	where, whereArgs := page.Where()
	rows, err := s.pool.Query(ctx,
		`SELECT id, event_key,
		        REPLACE(level::text, '_', '-') AS level,  -- DB→API 표기 (R-NTF-2)
		        title, body, target_screen,
		        target_params, read_at, created_at, expires_at
		 FROM notification
		 WHERE true`+where+`
		 ORDER BY `+page.OrderSQL()+`
		 LIMIT $`+strconv.Itoa(len(whereArgs)+1),
		append(append([]any{}, whereArgs...), page.FetchLimit())...)
	if err != nil {
		return nil, "", false, fmt.Errorf("ntfstore: 목록 조회 실패: %w", err)
	}
	defer rows.Close()

	var items []Notification
	for rows.Next() {
		var n Notification
		if err := rows.Scan(&n.ID, &n.EventKey, &n.Level, &n.Title, &n.Body,
			&n.TargetScreen, &n.TargetParams, &n.ReadAt, &n.CreatedAt, &n.ExpiresAt); err != nil {
			return nil, "", false, fmt.Errorf("ntfstore: 행 스캔 실패: %w", err)
		}
		items = append(items, n)
	}
	if err := rows.Err(); err != nil {
		return nil, "", false, fmt.Errorf("ntfstore: 행 반복 실패: %w", err)
	}

	hasMore := page.HasMore(len(items))

	// 초과분은 버린다 — 정한 건수만 돌려준다.
	if len(items) > page.Limit() {
		items = items[:page.Limit()]
	}

	// 커서는 이 쪽의 마지막 행(자른 뒤의 마지막)으로 만든다.
	//
	// 초과분 행 기준으로 만들면 그 행 자체가 다음 쪽에서 빠진다 — 읽은 건수와
	// 돌려준 건수가 달라지는 지점에서 행이 하나 사라진다.
	next := ""
	if hasMore && len(items) > 0 {
		last := items[len(items)-1]
		vals := []string{formatCursorTime(last.ReadAt), formatCursorTime(&last.CreatedAt), last.ID}
		nulls := []bool{last.ReadAt == nil, false, false}
		next = pagination.CursorOf(keys, vals, nulls)
	}
	return items, next, hasMore, nil
}

// formatCursorTime은 커서에 담을 시각 문자열을 만든다. NULL이면 빈 문자열.
func formatCursorTime(t *time.Time) string {
	if t == nil {
		return ""
	}
	return t.UTC().Format("2006-01-02T15:04:05.999999999Z07:00")
}

// UnreadCount는 미읽음 수를 반환한다 (GET /notifications/unread-count, R-NAV-5).
// 지시 26: R-NTF-2에 따라 action-required만 센다 — 완료형(info) 알림은 배지에 포함하지 않는다.
func (s *Store) UnreadCount(ctx context.Context) (int, error) {
	var count int
	err := s.pool.QueryRow(ctx,
		"SELECT COUNT(*) FROM notification WHERE read_at IS NULL AND level = 'action_required'").Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("ntfstore: 미읽음 수 조회 실패: %w", err)
	}
	return count, nil
}

// MarkRead는 읽음 처리한다 (POST /notifications/{id}/read).
func (s *Store) MarkRead(ctx context.Context, id string) error {
	tag, err := s.pool.Exec(ctx,
		"UPDATE notification SET read_at = now() WHERE id = $1 AND read_at IS NULL",
		id)
	if err != nil {
		return fmt.Errorf("ntfstore: 읽음 처리 실패: %w", err)
	}
	if tag.RowsAffected() == 0 {
		// 없거나 이미 읽음 — 없음과 구분하지 않음 (멱등)
		return nil
	}
	return nil
}

// MarkAllRead는 전체 읽음 처리한다 (POST /notifications/read-all).
func (s *Store) MarkAllRead(ctx context.Context) (int, error) {
	tag, err := s.pool.Exec(ctx,
		"UPDATE notification SET read_at = now() WHERE read_at IS NULL")
	if err != nil {
		return 0, fmt.Errorf("ntfstore: 전체 읽음 실패: %w", err)
	}
	return int(tag.RowsAffected()), nil
}

// Publish은 알림을 1건 생성한다. event_key가 중복이면 건너뛴다 (멱등 — 재구축 안전).
// level은 API 표기(action-required) 또는 DB 표기(action_required)를 수용한다.
func (s *Store) Publish(ctx context.Context, eventKey, level, title string, body, targetScreen *string, targetParams []byte, retentionDays int) error {
	id := "ntf-" + ulid.New()

	// API 표기 → DB 표기 매핑
	dbLevel := level
	if level == LevelActionRequired {
		dbLevel = levelActionRequiredDB
	}

	var expiresAt interface{}
	if retentionDays > 0 {
		expiresAt = time.Now().AddDate(0, 0, retentionDays)
	}

	_, err := s.pool.Exec(ctx,
		`INSERT INTO notification (id, event_key, level, title, body, target_screen, target_params, expires_at)
		 VALUES ($1, $2, $3::notification_level, $4, $5, $6, $7, $8)
		 ON CONFLICT (event_key) DO NOTHING`,
		id, eventKey, dbLevel, title, body, targetScreen, targetParams, expiresAt)
	if err != nil {
		return fmt.Errorf("ntfstore: 알림 생성 실패: %w", err)
	}
	return nil
}

// PurgeExpired는 보관 기간 경과분을 정리한다 (DELETE /notifications/purge, R-NTF-4).
// 반환: 삭제된 건수.
func (s *Store) PurgeExpired(ctx context.Context) (int, error) {
	tag, err := s.pool.Exec(ctx,
		"DELETE FROM notification WHERE expires_at IS NOT NULL AND expires_at <= now()")
	if err != nil {
		return 0, fmt.Errorf("ntfstore: 정리 실패: %w", err)
	}
	return int(tag.RowsAffected()), nil
}

// RebuildResult는 알림 재구축 결과 요약이다 (지시 31 D-20).
type RebuildResult struct {
	Scanned int // 스캔한 원천 레코드 수
	Created int // 새로 생성한 알림 수
	Skipped int // 건너뛴 수 (이미 있음 또는 보관 기간 경과)
}

// Rebuild는 알림을 재구축한다 (POST /notifications/rebuild — 지시 31 D-20, R-NTF-3).
// 원천 테이블(ingest_job·backup)을 훑어 지시 26의 이벤트 키와 똑같은 키로
// Publish를 다시 호출한다. Publish는 event_key 중복이면 건너뛰므로 멱등하다.
// 기존 알림 행은 지우지 않는다 — 이미 읽은 알림의 읽음 상태가 보존된다.
// 검수 큐 임계·복원 완료 알림은 원천 기록이 없으므로 재구축 대상이 아니다.
// 보관 기간(retentionDays, 설정 테이블)보다 오래된 원천은 건너뛴다.
// 페이로드 생성(제목·본문·등급·targetScreen)은 ntfevent가 담당한다 — 발행 코드와 한 곳 공유.
func (s *Store) Rebuild(ctx context.Context) (RebuildResult, error) {
	var res RebuildResult

	// 보관 기간은 설정에서 읽는다 (없으면 기본 30일).
	retentionDays := 30
	var raw interface{}
	if err := s.pool.QueryRow(ctx,
		"SELECT value FROM setting WHERE key = 'notificationsRetentionDays'").Scan(&raw); err == nil {
		if n, ok := raw.(int64); ok {
			retentionDays = int(n)
		}
	}
	cutoff := time.Now().AddDate(0, 0, -retentionDays)

	// 검수 대기 수 캐시 (버킷별 1회 쿼리).
	pendingCache := map[string]int{}
	pendingFor := func(bucketID string) int {
		if v, ok := pendingCache[bucketID]; ok {
			return v
		}
		var n int
		_ = s.pool.QueryRow(ctx,
			"SELECT count(*) FROM review_item WHERE bucket_id = $1 AND state = 'pending'",
			bucketID).Scan(&n)
		pendingCache[bucketID] = n
		return n
	}

	// ① 인제스트 커밋 성공 알림 — 미리보기 노드 수 + 검수 대기 수로 페이로드.
	rows, err := s.pool.Query(ctx, `
		SELECT j.id, j.bucket_id,
		       COALESCE(jsonb_array_length(j.preview->'nodes'), 0)::int AS node_count
		FROM ingest_job j
		WHERE j.state = 'committed' AND j.queued_at >= $1
		ORDER BY j.queued_at`, cutoff)
	if err != nil {
		return res, fmt.Errorf("ntfstore: 재구축 인제스트 커밋 스캔 실패: %w", err)
	}
	for rows.Next() {
		var jobID, bucketID string
		var nodeCount int
		if err := rows.Scan(&jobID, &bucketID, &nodeCount); err != nil {
			rows.Close()
			return res, fmt.Errorf("ntfstore: 재구축 행 스캔 실패: %w", err)
		}
		res.Scanned++
		p := ntfevent.IngestCommitted(jobID, nodeCount, pendingFor(bucketID))
		created, err := s.publishIfAbsent(ctx, p, retentionDays)
		if err != nil {
			rows.Close()
			return res, err
		}
		if created {
			res.Created++
		} else {
			res.Skipped++
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return res, fmt.Errorf("ntfstore: 재구축 행 순회 실패: %w", err)
	}

	// ② 인제스트 실패 알림 — error_detail을 본문으로.
	rows2, err := s.pool.Query(ctx, `
		SELECT j.id, COALESCE(j.error_detail, '')
		FROM ingest_job j
		WHERE j.state = 'failed' AND j.queued_at >= $1
		ORDER BY j.queued_at`, cutoff)
	if err != nil {
		return res, fmt.Errorf("ntfstore: 재구축 인제스트 실패 스캔 실패: %w", err)
	}
	for rows2.Next() {
		var jobID, detail string
		if err := rows2.Scan(&jobID, &detail); err != nil {
			rows2.Close()
			return res, fmt.Errorf("ntfstore: 재구축 행 스캔 실패: %w", err)
		}
		res.Scanned++
		p := ntfevent.IngestFailed(jobID, detail)
		created, err := s.publishIfAbsent(ctx, p, retentionDays)
		if err != nil {
			rows2.Close()
			return res, err
		}
		if created {
			res.Created++
		} else {
			res.Skipped++
		}
	}
	rows2.Close()
	if err := rows2.Err(); err != nil {
		return res, fmt.Errorf("ntfstore: 재구축 행 순회 실패: %w", err)
	}

	// ③ 백업 성공 알림.
	rows3, err := s.pool.Query(ctx, `
		SELECT id FROM backup
		WHERE state = 'succeeded' AND created_at >= $1
		ORDER BY created_at`, cutoff)
	if err != nil {
		return res, fmt.Errorf("ntfstore: 재구축 백업 성공 스캔 실패: %w", err)
	}
	for rows3.Next() {
		var backupID string
		if err := rows3.Scan(&backupID); err != nil {
			rows3.Close()
			return res, fmt.Errorf("ntfstore: 재구축 행 스캔 실패: %w", err)
		}
		res.Scanned++
		p := ntfevent.BackupSucceeded(backupID)
		created, err := s.publishIfAbsent(ctx, p, retentionDays)
		if err != nil {
			rows3.Close()
			return res, err
		}
		if created {
			res.Created++
		} else {
			res.Skipped++
		}
	}
	rows3.Close()
	if err := rows3.Err(); err != nil {
		return res, fmt.Errorf("ntfstore: 재구축 행 순회 실패: %w", err)
	}

	// ④ 백업 실패 알림.
	rows4, err := s.pool.Query(ctx, `
		SELECT id FROM backup
		WHERE state = 'failed' AND created_at >= $1
		ORDER BY created_at`, cutoff)
	if err != nil {
		return res, fmt.Errorf("ntfstore: 재구축 백업 실패 스캔 실패: %w", err)
	}
	for rows4.Next() {
		var backupID string
		if err := rows4.Scan(&backupID); err != nil {
			rows4.Close()
			return res, fmt.Errorf("ntfstore: 재구축 행 스캔 실패: %w", err)
		}
		res.Scanned++
		p := ntfevent.BackupFailed(backupID)
		created, err := s.publishIfAbsent(ctx, p, retentionDays)
		if err != nil {
			rows4.Close()
			return res, err
		}
		if created {
			res.Created++
		} else {
			res.Skipped++
		}
	}
	rows4.Close()
	if err := rows4.Err(); err != nil {
		return res, fmt.Errorf("ntfstore: 재구축 행 순회 실패: %w", err)
	}

	return res, nil
}

// publishIfAbsent는 event_key가 없으면 발행하고 true를, 이미 있으면 false를 반환한다.
// Publish 자체도 ON CONFLICT DO NOTHING이라 멱등이지만, created/skipped 집계를 위해
// 사전에 존재 여부를 확인한다 (단일 사용자 — 경합 없음).
func (s *Store) publishIfAbsent(ctx context.Context, p ntfevent.Payload, retentionDays int) (bool, error) {
	var exists bool
	if err := s.pool.QueryRow(ctx,
		"SELECT EXISTS(SELECT 1 FROM notification WHERE event_key = $1)", p.EventKey).Scan(&exists); err != nil {
		return false, fmt.Errorf("ntfstore: 재구축 중복 확인 실패: %w", err)
	}
	if exists {
		return false, nil
	}
	targetScreen := &p.TargetScreen
	if err := s.Publish(ctx, p.EventKey, p.Level, p.Title, p.Body, targetScreen, p.TargetParams, retentionDays); err != nil {
		return false, err
	}
	return true, nil
}

// EnsureStoreAlive는 pgx 오류가 커넥션 문제인지 판별한다 (테스트 헬퍼).
func isConnError(err error) bool {
	return err != nil && errors.Is(err, context.Canceled)
}
