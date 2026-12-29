// Package reviewstore는 검수 큐의 PostgreSQL 접근을 담당한다.
// 규격: API 명세 §4.6 (검수 큐). 테이블: review_item.
// 검수는 웹 전용 (R-APP-2) — 신뢰도 승격은 여기서 관리한다.
package reviewstore

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/apitime"
	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
)

// ErrNotFound는 큐에 해당 항목이 없을 때 반환한다.
var ErrNotFound = errors.New("reviewstore: 검수 항목 없음")

// ErrAlreadyDecided는 이미 판정된 항목일 때 반환한다 (지시 18-2).
var ErrAlreadyDecided = errors.New("reviewstore: 이미 판정됨")

// ErrInvalidTag는 유효하지 않은 승격 태그일 때 반환한다.
var ErrInvalidTag = errors.New("reviewstore: 유효하지 않은 승격 태그")

// Item은 검수 큐 항목이다.
type Item struct {
	ID                 string
	BucketID           string
	TargetGID          string
	TargetKind         string
	ConfidenceAtSubmit *float64 // 스키마상 NULL 가능 (제출 시점 스냅샷 없음)
	PromotedTag        string
	State              string
	CreatedAt          string
}

// Store는 검수 큐 스토어다.
type Store struct {
	pool *pgxpool.Pool
}

// New는 검수 큐 스토어를 생성한다.
func New(pool *pgxpool.Pool) *Store {
	return &Store{pool: pool}
}

// List는 대기 중인 검수 항목을 반환한다.
func (s *Store) List(ctx context.Context, bucketID string, limit int) ([]Item, error) {
	items, _, _, err := s.ListPaged(ctx, bucketID, limit, "")
	return items, err
}

// ListPaged는 커서를 함께 받아 한 쪽을 돌려준다.
//
// 쪽 나누기는 커서 기반이다 (명세 2.3절, 지시 96 D-82). 정렬 순서는 예전과
// 같게 유지하고(created_at ASC), 정렬 키가 유일하지 않으므로 식별자를 결정
// 키로 덧붙인다. 버킷 필터가 커서 조건 앞에 들어가므로 자리는 그 뒤부터 센다.
func (s *Store) ListPaged(ctx context.Context, bucketID string, limit int, cursor string) ([]Item, string, bool, error) {
	keys := []pagination.Key{
		{Column: "created_at", Cast: "timestamptz"},
		{Column: "id"},
	}

	query := `SELECT id, bucket_id, target_gid, target_kind,
	                 confidence_at_submit, COALESCE(promoted_tag::text, ''), state, created_at
	        FROM review_item
	        WHERE state = 'pending'`
	args := []any{}

	if bucketID != "" {
		query += " AND bucket_id = $" + itoa(len(args)+1)
		args = append(args, bucketID)
	}

	// 커서 조건은 앞 인자 뒤부터 센다.
	page, err := pagination.ParseCursorAt(cursor, limit, len(args)+1, keys)
	if err != nil {
		return nil, "", false, err
	}
	where, whereArgs := page.Where()
	query += where
	query += " ORDER BY " + page.OrderSQL()
	query += " LIMIT $" + itoa(len(args)+len(whereArgs)+1)
	args = append(args, whereArgs...)
	args = append(args, page.FetchLimit())

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, "", false, err
	}
	defer rows.Close()

	items := []Item{}
	// 행의 생성 시각을 함께 기억해 둔다 — 커서를 만들 때 다시 조회하지 않으려고.
	var lastCreatedAt time.Time
	for rows.Next() {
		var it Item
		var createdAt time.Time
		if err := rows.Scan(
			&it.ID, &it.BucketID, &it.TargetGID, &it.TargetKind,
			&it.ConfidenceAtSubmit, &it.PromotedTag, &it.State, &createdAt,
		); err != nil {
			return nil, "", false, err
		}
		it.CreatedAt = apitime.Format(createdAt)
		items = append(items, it)
		lastCreatedAt = createdAt
	}
	if err := rows.Err(); err != nil {
		return nil, "", false, err
	}

	hasMore := page.HasMore(len(items))

	// 초과분은 버린다 — 정한 건수만 돌려준다.
	if len(items) > page.Limit() {
		items = items[:page.Limit()]
	}

	// 커서는 이 쪽의 마지막 행(자른 뒤의 마지막)으로 만든다.
	// 초과분 행을 쓰면 그 행이 다음 쪽에서 빠진다.
	next := ""
	if hasMore && len(items) > 0 {
		next = pagination.CursorOf(keys,
			[]string{lastCreatedAt.UTC().Format(time.RFC3339Nano), items[len(items)-1].ID},
			[]bool{false, false})
	}
	return items, next, hasMore, nil
}

// Stats는 큐 통계를 반환한다 — 임계 초과 여부 포함 (R-NTF-1).
// 임계는 기본 10건 (화면 06 규격).
func (s *Store) Stats(ctx context.Context) (map[string]any, error) {
	var total int
	err := s.pool.QueryRow(ctx,
		"SELECT count(*) FROM review_item WHERE state = 'pending'").Scan(&total)
	if err != nil {
		return nil, err
	}

	const threshold = 10
	result := map[string]any{
		"pending":       total,
		"threshold":     threshold,
		"overThreshold": total > threshold,
	}
	return result, nil
}

// Approve는 검수 항목을 승인한다 — 신뢰도 승격 (F6).
// 반환: 승격된 태그와 신뢰도.
// 지시 25: 콜백(callback)으로 그래프 반영을 받는다 — 콜백이 실패하면 롤백.
// 그래프 반영이 실패했을 때 항목은 pending으로 남아 다시 시도할 수 있다.
func (s *Store) Approve(ctx context.Context, gid string, callback func(ctx context.Context) error) (string, float64, error) {
	tag := "EXTRACTED"
	return s.decide(ctx, gid, "approved", &tag, callback)
}

// EditApprove는 수정 후 승인한다 (POST /review/items/{gid}/edit — F6).
// 요청: { confidenceTag, confidence, note? }.
// confidenceTag는 승격 태그(promoted_tag)로 반영 — 유효 값: EXTRACTED|INFERRED|AMBIGUOUS.
// 지시 24 A2: 반환 confidence는 요청한 값이다 (1.0 고정 금지).
// 지시 25: 콜백(callback)으로 그래프 반영을 받는다 — 콜백이 실패하면 롤백.
func (s *Store) EditApprove(ctx context.Context, gid string, tag string, confidence float64, note string, callback func(ctx context.Context) error) (string, float64, error) {
	switch tag {
	case "EXTRACTED", "INFERRED", "AMBIGUOUS":
	default:
		return "", 0, ErrInvalidTag
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// 승격 태그 수정 + 승인 결정 (원자적) — 상태 조건으로 동시성 방지
	// 지시 18-2: 상태 조건 추가 — 이미 판정된 행 덮어쓰기 방지
	res, err := tx.Exec(ctx,
		`UPDATE review_item
		 SET promoted_tag = $2::confidence_tag, state = 'approved', decided_at = now(),
		     decided_by_note = $3
		 WHERE target_gid = $1 AND state = 'pending'`,
		gid, tag, note)
	if err != nil {
		return "", 0, err
	}
	if res.RowsAffected() == 0 {
		// 없는 gid는 ErrNotFound, 이미 판정된 항목은 ErrAlreadyDecided (지시 24 A3)
		var state string
		err := tx.QueryRow(ctx, "SELECT state::text FROM review_item WHERE target_gid = $1", gid).Scan(&state)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", 0, ErrNotFound
		}
		if err != nil {
			return "", 0, err
		}
		return "", 0, ErrAlreadyDecided
	}

	// 지시 25: 콜백(그래프 반영) 실행 — 실패하면 롤백
	if callback != nil {
		if err := callback(ctx); err != nil {
			return "", 0, err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return "", 0, err
	}
	// 지시 24 A2: 반환 confidence는 요청한 값
	return tag, confidence, nil
}

// decide는 승인·거부의 공통 로직이다 — 조건부 갱신 → 콜백 → 커밋.
// 지시 25: 조건부 갱신이 0행이면 ErrNotFound/ErrAlreadyDecided를 반환하고,
// 콜백(그래프 반영)이 실패하면 롤백하고 그 오류를 돌려준다.
// promotedTag가 nil이 아니면 승격 태그로 반영한다.
func (s *Store) decide(ctx context.Context, gid, state string, promotedTag *string, callback func(ctx context.Context) error) (string, float64, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var tagResult string
	var confResult float64
	if promotedTag != nil {
		// 승인 — 태그와 신뢰도 반환
		tagResult = *promotedTag
		confResult = 1.0
	}

	// 조건부 갱신 — 지시 18-2: 이미 판정된 행 덮어쓰기 방지
	var query string
	var res interface{ RowsAffected() int64 }
	if promotedTag != nil {
		query = `UPDATE review_item SET state = $2, promoted_tag = $3::confidence_tag, decided_at = now() WHERE target_gid = $1 AND state = 'pending'`
		r, err := tx.Exec(ctx, query, gid, state, *promotedTag)
		if err != nil {
			return "", 0, err
		}
		res = r
	} else {
		query = `UPDATE review_item SET state = $2, decided_at = now() WHERE target_gid = $1 AND state = 'pending'`
		r, err := tx.Exec(ctx, query, gid, state)
		if err != nil {
			return "", 0, err
		}
		res = r
	}

	if res.RowsAffected() == 0 {
		// 없는 gid는 ErrNotFound, 이미 판정된 항목은 ErrAlreadyDecided (지시 24 A3)
		var currentState string
		err := tx.QueryRow(ctx, "SELECT state::text FROM review_item WHERE target_gid = $1", gid).Scan(&currentState)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", 0, ErrNotFound
		}
		if err != nil {
			return "", 0, err
		}
		return "", 0, ErrAlreadyDecided
	}

	// 지시 25: 콜백(그래프 반영) 실행 — 실패하면 롤백
	if callback != nil {
		if err := callback(ctx); err != nil {
			return "", 0, err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return "", 0, err
	}
	return tagResult, confResult, nil
}

// Reject는 검수 항목을 거부한다 — 큐에서만 제외, 원본 보존 (F6).
// 지시 18-2: 상태 조건 추가 — 이미 판정된 행 덮어쓰기 방지.
// 지시 25: 거부도 콜백을 받는다 — 거부도 그래프를 건드리는 경우를 대비해 일관된 구조.
func (s *Store) Reject(ctx context.Context, gid string, callback func(ctx context.Context) error) error {
	_, _, err := s.decide(ctx, gid, "rejected", nil, callback)
	return err
}

// itoa는 작은 양의 정수를 문자열로 변환한다 (쿼리 조립용).
func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	digits := []byte{}
	for n > 0 {
		digits = append([]byte{byte('0' + n%10)}, digits...)
		n /= 10
	}
	return string(digits)
}
