// graphwriter_adapter.go는 graphstore.StoreManager를 ingesthandler.GraphWriter로
// 연결하는 어댑터다 (지시 23 B1). 타입 분리를 유지하면서 인터페이스만 맞추한다.
package main

import (
	"context"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/ingesthandler"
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
