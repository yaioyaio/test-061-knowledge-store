// migration_adapter.go는 마이그레이션 실행기(migrationhandler)의 인터페이스를
// 실제 구현(graphstore·bucketstore·storesvc·backupstore)에 연결하는 어댑터다 (지시 32).
// 타입 분리를 유지하면서 인터페이스만 맞춘다 — 지시 23 B1·지시 31 D-21과 같은 방식.
package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/migrationhandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/storesvc"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// migrationGraphAdapter는 graphstore.StoreManager를 실행기의 GraphWorker로 연결한다.
// 값은 --param·쿼리 고정 (지시 32 — 쿼리 문자열에 값 이어 붙이기 금지).
type migrationGraphAdapter struct {
	mgr *graphstore.StoreManager
}

// UpsertNodes는 노드를 대상 스토어에 적재한다 (gid 그대로 — R-ID-1).
func (a *migrationGraphAdapter) UpsertNodes(ctx context.Context, bucketID string, nodes []migrationhandler.GraphNodeInput) error {
	gsnodes := make([]graphstore.NodeInput, 0, len(nodes))
	for _, n := range nodes {
		// 지시 48 K1: 병합 복사는 소스 노드 속성을 빠짐없이 옮긴다 —
		// 유형·발췌가 빠지면 대상에서 원문 컨텍스트(§4.4)가 죽는다.
		gsnodes = append(gsnodes, graphstore.NodeInput{
			GID:           n.GID,
			Label:         n.Label,
			Kind:          n.Kind,
			ConfidenceTag: n.ConfidenceTag,
			Confidence:    n.Confidence,
			Source:        n.Source,
			CreatedAt:     n.CreatedAt,
			Excerpt:       n.Excerpt,
		})
	}
	return a.mgr.UpsertNodes(ctx, bucketID, gsnodes)
}

// UpsertEdges는 간선을 양 끝 gid로 대상 스토어에 잇는다 (관계 재바인딩).
func (a *migrationGraphAdapter) UpsertEdges(ctx context.Context, bucketID string, edges []migrationhandler.GraphEdgeInput) error {
	gsed := make([]graphstore.EdgeInput, 0, len(edges))
	for _, e := range edges {
		gsed = append(gsed, graphstore.EdgeInput{
			SrcGID:   e.SrcGID,
			DstGID:   e.DstGID,
			EdgeType: e.EdgeType,
		})
	}
	return a.mgr.UpsertEdges(ctx, bucketID, gsed)
}

// ListNodes는 스토어의 전체 노드를 읽는다 — 화이트리스트 뷰 all_nodes를 쓴다.
func (a *migrationGraphAdapter) ListNodes(ctx context.Context, bucketID string) ([]migrationhandler.GraphNodeInput, error) {
	results, err := a.mgr.Query(ctx, bucketID, "all_nodes", map[string]any{
		"confidence": "all",
		"offset":     0,
		"limit":      100000,
	})
	if err != nil {
		// 지시 480: 스토어 파일이 아직 없는 버킷은 비어 있는 것으로 본다(명세 §4.7 ③).
		if errors.Is(err, graphstore.ErrStoreNotFound) {
			return []migrationhandler.GraphNodeInput{}, nil
		}
		return nil, err
	}
	out := make([]migrationhandler.GraphNodeInput, 0, len(results))
	for _, r := range results {
		out = append(out, migrationhandler.GraphNodeInput{
			GID:           r.GID,
			Label:         r.Label,
			Kind:          r.Type,
			ConfidenceTag: r.ConfidenceTag,
			Confidence:    r.Confidence,
			Source:        r.Source,
			CreatedAt:     r.CreatedAt,
			Excerpt:       r.Excerpt,
		})
	}
	return out, nil
}

// ListEdges는 스토어의 전체 간선을 읽는다.
func (a *migrationGraphAdapter) ListEdges(ctx context.Context, bucketID string) ([]migrationhandler.GraphEdgeInput, error) {
	edges, err := a.mgr.ListEdges(ctx, bucketID)
	if err != nil {
		if errors.Is(err, graphstore.ErrStoreNotFound) {
			return []migrationhandler.GraphEdgeInput{}, nil
		}
		return nil, err
	}
	out := make([]migrationhandler.GraphEdgeInput, 0, len(edges))
	for _, e := range edges {
		out = append(out, migrationhandler.GraphEdgeInput{
			SrcGID:   e.SrcGID,
			DstGID:   e.DstGID,
			EdgeType: e.EdgeType,
		})
	}
	return out, nil
}

// CountNodes는 스토어의 노드 수를 반환한다 — 화이트리스트 카운트 뷰를 쓴다.
// 노드 수는 스토어 통계에서 얻는다.
func (a *migrationGraphAdapter) CountNodes(ctx context.Context, bucketID string) (int64, error) {
	stats, err := a.mgr.GetStats(ctx, bucketID)
	if err != nil {
		if errors.Is(err, graphstore.ErrStoreNotFound) {
			return 0, nil
		}
		return 0, err
	}
	return stats.NodeCount, nil
}

// CountEdges는 스토어의 간선 수를 반환한다.
func (a *migrationGraphAdapter) CountEdges(ctx context.Context, bucketID string) (int64, error) {
	n, err := a.mgr.CountEdges(ctx, bucketID)
	if err != nil {
		if errors.Is(err, graphstore.ErrStoreNotFound) {
			return 0, nil
		}
		return 0, err
	}
	return n, nil
}

// EnsureExternalRef는 대상 스토어에 외부 참조 간선을 만든다 (지시 38 F1 — 병합 보존).
func (a *migrationGraphAdapter) EnsureExternalRef(ctx context.Context, bucketID, srcGID, dstGID string) error {
	return a.mgr.EnsureExternalRef(ctx, bucketID, srcGID, dstGID)
}

// migrationCreatorAdapter는 대상 버킷(+스토어) 생성을 담당한다 (지시 32 D-22).
// 버킷 테이블에 행을 만들고 스토어를 함께 생성한다 — 지시 23 B2와 같은 방식.
type migrationCreatorAdapter struct {
	pool        *pgxpool.Pool
	graphStores *graphstore.StoreManager
}

// CreateMergedBucket은 대상 버킷과 그 스토어 행을 만든다. 반환은 버킷 ID.
func (a *migrationCreatorAdapter) CreateMergedBucket(ctx context.Context, name string) (string, error) {
	// 워크스페이스는 단일 (시드).
	var wsID string
	if err := a.pool.QueryRow(ctx, "SELECT id FROM workspace LIMIT 1").Scan(&wsID); err != nil {
		return "", fmt.Errorf("마이그레이션: 워크스페이스 조회 실패: %w", err)
	}

	id := "bkt-" + ulid.New()
	// 기존 활성 버킷 수 다음 순서.
	var count int
	_ = a.pool.QueryRow(ctx, "SELECT count(*) FROM bucket WHERE state = 'active'").Scan(&count)

	if _, err := a.pool.Exec(ctx,
		`INSERT INTO bucket (id, workspace_id, name, ingest_mode, sort_order, state)
		 VALUES ($1, $2, $3, 'manual'::ingest_mode, $4, 'active')`,
		id, wsID, name, count+1); err != nil {
		return "", fmt.Errorf("마이그레이션: 대상 버킷 생성 실패: %w", err)
	}

	// 스토어 행 생성 (지시 23 B2 — 버킷과 함께).
	storePath := a.graphStores.StorePath(id)
	if err := a.createStore(ctx, id, storePath); err != nil {
		// 스토어 생성 실패 시 버킷 행을 남기지 않는다.
		_, _ = a.pool.Exec(ctx, "DELETE FROM bucket WHERE id = $1", id)
		return "", err
	}
	return id, nil
}

// createStore는 스토어 행을 생성한다 — storesvc와 같은 로직을 재사용한다.
func (a *migrationCreatorAdapter) createStore(ctx context.Context, bucketID, storePath string) error {
	svc := storesvc.New(a.pool, "stores", "relate")
	return svc.CreateStore(ctx, bucketID, storePath)
}

// 미사용 import 정리 — database/sql·errors는 향후 확장용.
var _ = sql.ErrNoRows
var _ = errors.New
