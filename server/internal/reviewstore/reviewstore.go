// Package reviewstore는 검수 큐의 PostgreSQL 접근을 담당한다.
// 규격: API 명세 §4.6 (검수 큐). 테이블: review_item.
// 검수는 웹 전용 (R-APP-2) — 신뢰도 승격은 여기서 관리한다.
package reviewstore

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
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
	query := `SELECT id, bucket_id, target_gid, target_kind,
	                 confidence_at_submit, COALESCE(promoted_tag::text, ''), state, created_at::text
	        FROM review_item
	        WHERE state = 'pending'`
	args := []any{}

	if bucketID != "" {
		query += " AND bucket_id = $1"
		args = append(args, bucketID)
	}
	query += " ORDER BY created_at ASC LIMIT $" + itoa(len(args)+1)
	args = append(args, limit)

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := []Item{}
	for rows.Next() {
		var it Item
		if err := rows.Scan(
			&it.ID, &it.BucketID, &it.TargetGID, &it.TargetKind,
			&it.ConfidenceAtSubmit, &it.PromotedTag, &it.State, &it.CreatedAt,
		); err != nil {
			return nil, err
		}
		items = append(items, it)
	}
	return items, rows.Err()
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
func (s *Store) Approve(ctx context.Context, gid string) (string, float64, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var state string
	err = tx.QueryRow(ctx,
		"SELECT state FROM review_item WHERE target_gid = $1", gid).Scan(&state)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", 0, ErrNotFound
	}
	if err != nil {
		return "", 0, err
	}
	if state != "pending" {
		return "", 0, ErrAlreadyDecided
	}

	// 승인: 큐 항목 결정 + 노드 신뢰도 승격은 스토어 계층에서 수행
	// (여기서는 메타데이터만 — 그래프 승격은 후속, 노드가 Relate에 있음)
	// 지시 18-2: 상태 조건 추가 — 이미 판정된 행 덮어쓰기 방지
	tag, err := tx.Exec(ctx,
		"UPDATE review_item SET state = 'approved', decided_at = now() WHERE target_gid = $1 AND state = 'pending'",
		gid)
	if err != nil {
		return "", 0, err
	}
	if tag.RowsAffected() == 0 {
		// 대기 중이 아님 — 이미 판정됨
		var currentState string
		err := tx.QueryRow(ctx, "SELECT state::text FROM review_item WHERE target_gid = $1", gid).Scan(&currentState)
		if err != nil {
			return "", 0, ErrNotFound
		}
		return "", 0, ErrAlreadyDecided
	}

	if err := tx.Commit(ctx); err != nil {
		return "", 0, err
	}
	return "EXTRACTED", 1.0, nil
}

// Reject는 검수 항목을 거부한다 — 큐에서만 제외, 원본 보존 (F6).
// 지시 18-2: 상태 조건 추가 — 이미 판정된 행 덮어쓰기 방지
func (s *Store) Reject(ctx context.Context, gid string) error {
	// 먼저 상태 확인
	var state string
	err := s.pool.QueryRow(ctx, "SELECT state::text FROM review_item WHERE target_gid = $1", gid).Scan(&state)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if state != "pending" {
		return ErrAlreadyDecided
	}

	tag, err := s.pool.Exec(ctx,
		"UPDATE review_item SET state = 'rejected', decided_at = now() WHERE target_gid = $1 AND state = 'pending'",
		gid)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		// 동시성으로 인해 대기 중이 아님
		return ErrAlreadyDecided
	}
	return nil
}

// EditApprove는 수정 후 승인한다 (POST /review/items/{gid}/edit — F6).
// 요청: { confidenceTag, confidence, note? }.
// confidenceTag는 승격 태그(promoted_tag)로 반영 — 유효 값: EXTRACTED|INFERRED|AMBIGUOUS.
// 지시 24 A2: 반환 confidence는 요청한 값이다 (1.0 고정 금지).
// 지시 24 A3: 없는 gid는 ErrNotFound(404), 이미 판정된 항목은 ErrAlreadyDecided(409).
// 지시 24 A4: 이 함수는 DB만 변경한다 — 그래프 반영은 핸들러에서 먼저 수행한다.
func (s *Store) EditApprove(ctx context.Context, gid string, tag string, confidence float64, note string) (string, float64, error) {
	switch tag {
	case "EXTRACTED", "INFERRED", "AMBIGUOUS":
	default:
		return "", 0, ErrInvalidTag
	}

	// 지시 24 A3: 존재 여부와 상태 먼저 확인 — 404/409 구별
	var state string
	err := s.pool.QueryRow(ctx,
		"SELECT state::text FROM review_item WHERE target_gid = $1", gid).Scan(&state)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", 0, ErrNotFound
	}
	if err != nil {
		return "", 0, err
	}
	if state != "pending" {
		return "", 0, ErrAlreadyDecided
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// 승격 태그 수정 + 승인 결정 (원자적) — 상태 조건으로 동시성 방지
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
		// 동시성으로 인해 대기 중이 아님
		return "", 0, ErrAlreadyDecided
	}

	if err := tx.Commit(ctx); err != nil {
		return "", 0, err
	}
	// 지시 24 A2: 반환 confidence는 요청한 값
	return tag, confidence, nil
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
