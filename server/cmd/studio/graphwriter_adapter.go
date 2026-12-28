// graphwriter_adapter.go는 graphstore.StoreManager를 핸들러 인터페이스로
// 연결하는 어댑터다 (지시 23 B1·지시 31 D-21). 타입 분리를 유지하면서 인터페이스만 맞춘다.
package main

import (
	"context"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/ingesthandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/storehandler"
)

// graphWriterAdapter는 graphstore.StoreManager를 감싼다.
type graphWriterAdapter struct {
	mgr *graphstore.StoreManager
}

// UpsertNodes는 지시 23 B1 — 노드를 그래프에 적재한다 (멱등).
func (a *graphWriterAdapter) UpsertNodes(ctx context.Context, bucketID string, nodes []ingesthandler.NodeInput) error {
	gsnodes := make([]graphstore.NodeInput, 0, len(nodes))
	for _, n := range nodes {
		gsnodes = append(gsnodes, graphstore.NodeInput{
			GID:           n.GID,
			Label:         n.Label,
			Kind:          n.Kind,
			ConfidenceTag: n.ConfidenceTag,
			Confidence:    n.Confidence,
			Source:        n.Source,
			CreatedAt:     n.CreatedAt,
		})
	}
	return a.mgr.UpsertNodes(ctx, bucketID, gsnodes)
}

// graphRebuilderAdapter는 graphstore.StoreManager를 storehandler.GraphRebuilder로 연결한다 (지시 31 D-21).
type graphRebuilderAdapter struct {
	mgr *graphstore.StoreManager
}

// UpsertNodes는 재구축 시 노드를 그래프에 적재한다 (멱등 MERGE).
func (a *graphRebuilderAdapter) UpsertNodes(ctx context.Context, bucketID string, nodes []storehandler.RebuildNodeInput) error {
	gsnodes := make([]graphstore.NodeInput, 0, len(nodes))
	for _, n := range nodes {
		gsnodes = append(gsnodes, graphstore.NodeInput{
			GID:           n.GID,
			Label:         n.Label,
			Kind:          n.Kind,
			ConfidenceTag: n.ConfidenceTag,
			Confidence:    n.Confidence,
			Source:        n.Source,
			CreatedAt:     n.CreatedAt,
		})
	}
	return a.mgr.UpsertNodes(ctx, bucketID, gsnodes)
}

// Promote는 검수 승인 결과를 그래프에 반영한다 (지시 26 규칙 — 신뢰도 1.0).
func (a *graphRebuilderAdapter) Promote(ctx context.Context, bucketID, gid, tag string, confidence float64) error {
	return a.mgr.Promote(ctx, bucketID, gid, tag, confidence)
}
