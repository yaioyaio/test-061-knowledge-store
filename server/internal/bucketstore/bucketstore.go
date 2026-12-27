// Package bucketstore는 버킷 메타데이터 CRUD를 담당한다.
// 테이블: bucket — DB 스키마 §4
// 계층: 소비 계층의 검색 파사드가 버킷 목록·이름을 조회할 때 사용.
package bucketstore

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Bucket은 버킷 도메인 모델이다.
type Bucket struct {
	ID          string
	Name        string
	SortOrder   int
	State       string
	Exception   bool // integration_exception — 예외 버킷 여부 (R-INT-1)
	CreatedAt   string
	UpdatedAt   string
}

// Store는 PostgreSQL 접근을 캡슐화한다.
type Store struct {
	pool *pgxpool.Pool
}

// New는 연결 풀을 받아 스토어를 만든다.
func New(pool *pgxpool.Pool) *Store {
	return &Store{pool: pool}
}

// ListActive는 활성 버킷을 정렬 순서대로 반환한다.
func (s *Store) ListActive(ctx context.Context) ([]Bucket, error) {
	rows, err := s.pool.Query(ctx,
		`SELECT id, name, sort_order, state::text, integration_exception
		 FROM bucket
		 WHERE state = 'active'
		 ORDER BY sort_order, id`)
	if err != nil {
		return nil, fmt.Errorf("bucketstore: 버킷 목록 조회 실패: %w", err)
	}
	defer rows.Close()

	var buckets []Bucket
	for rows.Next() {
		var b Bucket
		if err := rows.Scan(&b.ID, &b.Name, &b.SortOrder, &b.State, &b.Exception); err != nil {
			return nil, fmt.Errorf("bucketstore: 행 스캔 실패: %w", err)
		}
		buckets = append(buckets, b)
	}
	return buckets, rows.Err()
}

// GetByName은 버킷 이름으로 조회한다.
func (s *Store) GetByName(ctx context.Context, name string) (*Bucket, error) {
	var b Bucket
	err := s.pool.QueryRow(ctx,
		`SELECT id, name, sort_order, state::text, integration_exception
		 FROM bucket WHERE name = $1 AND state = 'active'`,
		name,
	).Scan(&b.ID, &b.Name, &b.SortOrder, &b.State, &b.Exception)
	if err != nil {
		return nil, fmt.Errorf("bucketstore: 버킷 조회 실패: %w", err)
	}
	return &b, nil
}