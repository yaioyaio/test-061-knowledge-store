// PoolImpl은 PostgreSQL 기반 JobStatePool 구현체다.
package ingestrunner

import (
	"context"
	"fmt"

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

// ── 지시 115 D-101 — 기동 정리 (실패 확인 후 기대값으로 고친 쪽) ────────────

// InterruptedJobIDs는 running·queued 인제스트 잡의 id 목록을 반환한다.
// 정리 직전에 읽어 알림에 쓴다 (정리가 이 목록과 같은 조건으로 상태를 바꾼다).
func (p *PGPool) InterruptedJobIDs(ctx context.Context) ([]string, error) {
	rows, err := p.pool.Query(ctx,
		`SELECT id FROM ingest_job WHERE state IN ('running', 'queued')`)
	if err != nil {
		return nil, fmt.Errorf("인제스트: 재시작 정리 실패: %w", err)
	}
	defer rows.Close()
	ids := make([]string, 0, 8)
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("인제스트: 재시작 정리 실패: %w", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("인제스트: 재시작 정리 실패: %w", err)
	}
	return ids, nil
}

// FailInterruptedJobs는 running·queued 인제스트 잡을 failed로 바꾼다.
// 바꾼 행 수를 반환한다. preview_ready는 건드리지 않는다 (지시 115 결정 1).
func (p *PGPool) FailInterruptedJobs(ctx context.Context, detail string) (int64, error) {
	tag, err := p.pool.Exec(ctx,
		`UPDATE ingest_job SET state = 'failed', error_detail = $1, finished_at = now()
		 WHERE state IN ('running', 'queued')`,
		detail)
	if err != nil {
		return 0, fmt.Errorf("인제스트: 재시작 정리 실패: %w", err)
	}
	return tag.RowsAffected(), nil
}

// FailInterruptedBackups는 running·queued 백업을 failed로 바꾼다.
// 백업 파일·레코드는 지우지 않는다 (지시 115 결정 2 — 보수적: 보존).
// 바꾼 행 수를 반환한다.
func (p *PGPool) FailInterruptedBackups(ctx context.Context, detail string) (int64, error) {
	tag, err := p.pool.Exec(ctx,
		`UPDATE backup SET state = 'failed', error_detail = $1, finished_at = now()
		 WHERE state IN ('running', 'queued')`,
		detail)
	if err != nil {
		return 0, fmt.Errorf("백업: 재시작 정리 실패: %w", err)
	}
	return tag.RowsAffected(), nil
}
