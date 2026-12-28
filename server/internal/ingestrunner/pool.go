// PoolImpl은 PostgreSQL 기반 JobStatePool 구현체다.
package ingestrunner

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
)

// PGPool은 pgxpool 기반 JobStatePool 구현체다.
type PGPool struct {
	pool *pgxpool.Pool
}

// NewPGPool은 PGPool을 생성한다.
func NewPGPool(pool *pgxpool.Pool) *PGPool {
	return &PGPool{pool: pool}
}

// MarkFailed는 잡을 failed로 만든다.
func (p *PGPool) MarkFailed(ctx context.Context, jobID, errorDetail string) error {
	_, err := p.pool.Exec(ctx,
		"UPDATE ingest_job SET state = 'failed', error_detail = $1 WHERE id = $2",
		errorDetail, jobID)
	return err
}

// GetState는 잡 상태를 반환한다.
func (p *PGPool) GetState(ctx context.Context, jobID string) (string, error) {
	var state string
	err := p.pool.QueryRow(ctx,
		"SELECT state::text FROM ingest_job WHERE id = $1", jobID).Scan(&state)
	return state, err
}
