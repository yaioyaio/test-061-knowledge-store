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
// 지시 45 D-38: 발췌(Excerpt)도 전달한다.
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
			Excerpt:       n.Excerpt,
		})
	}
	return a.mgr.UpsertNodes(ctx, bucketID, gsnodes)
}

// UpsertEdges는 지시 42 D-34 — 미리보기 간선을 그래프에 적재한다 (멱등).
// 양 끝 gid가 스토어에 없으면 graphstore가 건너뛴다. 간선 속성은 기존 규칙(기본 타입)을 쓴다.
func (a *graphWriterAdapter) UpsertEdges(ctx context.Context, bucketID string, edges []ingesthandler.EdgeInput) error {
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

// graphRebuilderAdapter는 graphstore.StoreManager를 storehandler.GraphRebuilder로 연결한다 (지시 31 D-21).
type graphRebuilderAdapter struct {
	mgr *graphstore.StoreManager
}

// UpsertNodes는 재구축 시 노드를 그래프에 적재한다 (멱등 MERGE).
// 지시 45 D-38: 발췌(Excerpt)도 전달한다.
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
			Excerpt:       n.Excerpt,
		})
	}
	return a.mgr.UpsertNodes(ctx, bucketID, gsnodes)
}

// Promote는 검수 승인 결과를 그래프에 반영한다 (지시 26 규칙 — 신뢰도 1.0).
func (a *graphRebuilderAdapter) Promote(ctx context.Context, bucketID, gid, tag string, confidence float64) error {
	return a.mgr.Promote(ctx, bucketID, gid, tag, confidence)
}

// UpsertManualEdges는 재구축 시 수동 링크 간선을 다시 넣는다 (지시 36 A3).
// 링크 기록 파일에서 읽은 간선을 스토어에 멱등 적재한다.
func (a *graphRebuilderAdapter) UpsertManualEdges(ctx context.Context, bucketID string, edges []storehandler.RebuildEdgeInput) error {
	gsed := make([]graphstore.ManualEdgeInput, 0, len(edges))
	for _, e := range edges {
		gsed = append(gsed, graphstore.ManualEdgeInput{
			SrcGID:    e.SrcGID,
			DstGID:    e.DstGID,
			EdgeType:  e.EdgeType,
			CreatedAt: e.CreatedAt,
		})
	}
	return a.mgr.UpsertManualEdges(ctx, bucketID, gsed)
}

// UpsertEdges는 지시 42 D-34 — 재구축 시 인제스트 미리보기 간선을 다시 넣는다.
// 양 끝 gid가 스토어에 없으면 graphstore가 건너뛴다 (기존 규칙).
func (a *graphRebuilderAdapter) UpsertEdges(ctx context.Context, bucketID string, edges []storehandler.RebuildEdgeInput) error {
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
