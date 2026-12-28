// 스토어 재구축 (지시 31 D-21 — API 명세 §4.8).
// 규격: POST /stores/rebuild, 요청 본문 { bucketId } — 버킷 단위 재구축.
// 절차: 스토어 실행 중 409 → 현재 스토어 파일을 pre-rebuild-{시각}으로 보관 →
// committed 인제스트 잡의 미리보기를 시간순으로 UpsertNodes → 검수 승인 반영(Promote) →
// 위키 트리거·태그 재계산 요청. 실패하면 새 파일을 치우고 보관본을 원래 이름으로 되돌린다.
// 원본 마크다운(P1)은 건드리지 않는다 — 그래프는 파생물이다.

package storehandler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// RebuildResult는 재구축 결과 요약이다.
type RebuildResult struct {
	BucketID     string `json:"bucketId"`
	Jobs         int    `json:"jobs"`         // 재적재한 잡 수
	Nodes        int    `json:"nodes"`        // 재적재한 노드 수
	SkippedJobs  int    `json:"skippedJobs"`  // 2마디 gid 등 건너뛴 잡 수
	Promoted     int    `json:"promoted"`     // 검수 승인 반영 수
	Links        int    `json:"links"`        // 수동 링크 다시 넣은 수 (지시 36 A3)
	SkippedLinks int    `json:"skippedLinks"` // 링크 기록에서 건너뛴 깨진 줄 수 (지시 36 A3)
	Edges        int    `json:"edges"`        // 인제스트 미리보기 간선 다시 넣은 수 (지시 42 D-34)
}

// gidShapeRe는 전역 gid 형식 정규식이다 — DB 스키마 is_gid와 동일 (지시 23 B3).
// 2마디(콜론 1개) gid는 v0.45 이전 형식이라 재구축에서 건너뛴다.
var gidShapeRe = regexp.MustCompile(`^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$`)

// rebuildPreview는 미리보기 JSON 구조다 — 워커가 저장한 {"nodes": [...], "edges": [...], "excludedGids": [...]}.
// 지시 41 D-33: 선택 적재를 위해 excludedGids를 같은 열에 함께 저장한다 (열 추가 금지).
// 지시 42 D-34: 간선을 위해 edges를 같은 열에 함께 저장한다 (열 추가 금지).
type rebuildPreview struct {
	Nodes        []rebuildNode `json:"nodes"`
	Edges        []rebuildEdge `json:"edges,omitempty"`
	ExcludedGids []string      `json:"excludedGids,omitempty"`
}

// rebuildEdge는 미리보기 간선 한 건이다 (지시 42 D-34).
type rebuildEdge struct {
	SrcGID        string  `json:"srcGid"`
	DstGID        string  `json:"dstGid"`
	EdgeType      string  `json:"edgeType"`
	ConfidenceTag string  `json:"confidenceTag"`
	Confidence    float64 `json:"confidence"`
	Source        string  `json:"source"`
}

// rebuildNode는 미리보기 노드 한 건이다.
type rebuildNode struct {
	GID           string  `json:"gid"`
	Label         string  `json:"label"`
	Type          string  `json:"type"`
	ConfidenceTag string  `json:"confidenceTag"`
	Confidence    float64 `json:"confidence"`
	Source        string  `json:"source"`
	Excerpt       string  `json:"excerpt"`
}

// Rebuild는 그래프를 재구축한다 (POST /stores/rebuild — 지시 31 D-21).
// 엔드포인트 경로에 버킷 ID가 없으므로 요청 본문으로 받는다: { "bucketId": "bkt-..." }.
func (h *Handler) Rebuild(w http.ResponseWriter, r *http.Request) {
	var req struct {
		BucketID string `json:"bucketId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.BucketID == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "bucketId가 필요합니다."
		problem.Write(w, p)
		return
	}

	if h.pool == nil || h.graph == nil {
		p := problem.New(problem.CodeInternalError, http.StatusInternalServerError)
		p.Detail = "재구축에 필요한 구성이 없습니다."
		problem.Write(w, p)
		return
	}

	// 버킷 존재 확인.
	// 지시 51 D-40: 완전 삭제(purged)된 버킷은 재구축 대상이 아니다 —
	// 행은 남아 있으나 스토어 파일은 보관 폴더로 옮겨졌으므로 재구축하면 안 된다.
	var bucketState string
	if err := h.pool.QueryRow(r.Context(),
		"SELECT state::text FROM bucket WHERE id = $1", req.BucketID).Scan(&bucketState); err != nil {
		h.log.Error("버킷 존재 확인 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if bucketState == "purged" {
		p := problem.New(problem.CodeBucketNotFound, http.StatusNotFound)
		p.Detail = "완전 삭제된 버킷은 재구축할 수 없습니다."
		problem.Write(w, p)
		return
	}

	// 스토어 실행 중이면 409 — 실행 중에는 파일을 만지지 않는다.
	var storeState string
	err := h.pool.QueryRow(r.Context(),
		"SELECT state::text FROM bucket_store WHERE bucket_id = $1", req.BucketID).Scan(&storeState)
	if err == nil && storeState == "running" {
		p := problem.New(problem.CodeStoreBusy, http.StatusConflict)
		p.Detail = "스토어가 실행 중입니다. 먼저 중지한 뒤 재구축하세요."
		problem.Write(w, p)
		return
	}

	res, err := h.runRebuild(r.Context(), req.BucketID)
	if err != nil {
		h.log.Error("스토어 재구축 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 끝나면 위키 트리거와 태그 재계산을 요청한다 (지시 31 D-21).
	if h.wikiTrigger != nil {
		h.wikiTrigger.Request(req.BucketID)
	}
	if h.tagTrigger != nil {
		h.tagTrigger.Request()
	}

	_ = json.NewEncoder(w).Encode(res)
}

// runRebuild는 재구축 절차를 수행한다 (지시 31 D-21).
// 실패하면 새 스토어 파일을 치우고 보관본을 원래 이름으로 되돌린다.
func (h *Handler) runRebuild(ctx context.Context, bucketID string) (RebuildResult, error) {
	res := RebuildResult{BucketID: bucketID}

	// 현재 스토어 파일을 보관 (지우지 않는다).
	storePath := filepath.Join(h.storeDir, bucketID+".rl")
	backupPath := ""
	if _, statErr := os.Stat(storePath); statErr == nil {
		stamp := time.Now().UTC().Format("20060102T150405Z")
		backupPath = storePath + ".pre-rebuild-" + stamp
		if err := os.Rename(storePath, backupPath); err != nil {
			return res, fmt.Errorf("재구축: 스토어 보관 실패: %w", err)
		}
	}

	// committed 인제스트 잡을 시간순으로 조회한다.
	rows, err := h.pool.Query(ctx,
		`SELECT id, preview FROM ingest_job
		 WHERE bucket_id = $1 AND state = 'committed'
		 ORDER BY queued_at ASC`, bucketID)
	if err != nil {
		h.restoreBackup(storePath, backupPath)
		return res, fmt.Errorf("재구축: 잡 조회 실패: %w", err)
	}
	defer rows.Close()

	type jobPreview struct {
		jobID string
		nodes []RebuildNodeInput
		edges []RebuildEdgeInput
	}
	var jobs []jobPreview

	for rows.Next() {
		var jobID string
		var previewRaw []byte
		if err := rows.Scan(&jobID, &previewRaw); err != nil {
			h.restoreBackup(storePath, backupPath)
			return res, fmt.Errorf("재구축: 잡 행 스캔 실패: %w", err)
		}
		var pv rebuildPreview
		if err := json.Unmarshal(previewRaw, &pv); err != nil {
			// 미리보기 파싱 실패는 그 잡을 건너뛴다 (옛 형식 가능성).
			res.SkippedJobs++
			continue
		}
		// 지시 41 D-33: 제외한 gid 집합을 만든다 — 재구축 때 제외한 노드는 되살리지 않는다.
		excluded := make(map[string]bool)
		for _, gid := range pv.ExcludedGids {
			excluded[gid] = true
		}
		// 2마디 gid가 든 잡은 건너뛴다 (지시 31 — v0.45 이전 형식).
		skip := false
		nodes := make([]RebuildNodeInput, 0, len(pv.Nodes))
		for _, n := range pv.Nodes {
			if excluded[n.GID] {
				continue // 지시 41 D-33: 선택 적재로 제외한 노드는 재구축할 때도 건너뛴다.
			}
			if !gidShapeRe.MatchString(n.GID) {
				skip = true
				break
			}
			nodes = append(nodes, RebuildNodeInput{
				GID:           n.GID,
				Label:         n.Label,
				Kind:          n.Type,
				ConfidenceTag: n.ConfidenceTag,
				Confidence:    n.Confidence,
				Source:        n.Source,
				Excerpt:       n.Excerpt, // 지시 45 D-38: 재구축도 발췌를 다시 적재한다
			})
		}
		if skip {
			res.SkippedJobs++
			continue
		}
		// 지시 42 D-34: 간선도 다시 넣는다 — 제외한 노드를 끝으로 가진 간선은 넣지 않는다.
		edges := make([]RebuildEdgeInput, 0, len(pv.Edges))
		for _, e := range pv.Edges {
			if excluded[e.SrcGID] || excluded[e.DstGID] {
				continue
			}
			if !gidShapeRe.MatchString(e.SrcGID) || !gidShapeRe.MatchString(e.DstGID) {
				// 간선 양 끝 gid가 어긋나면 그 간선만 건너뛴다 (잡 전체는 유지).
				continue
			}
			edges = append(edges, RebuildEdgeInput{
				SrcGID:   e.SrcGID,
				DstGID:   e.DstGID,
				EdgeType: e.EdgeType,
			})
		}
		jobs = append(jobs, jobPreview{jobID: jobID, nodes: nodes, edges: edges})
	}
	if err := rows.Err(); err != nil {
		h.restoreBackup(storePath, backupPath)
		return res, fmt.Errorf("재구축: 잡 순회 실패: %w", err)
	}

	// 잡별 UpsertNodes + UpsertEdges — 실패하면 새 파일을 치우고 보관본을 되돌린다.
	for _, j := range jobs {
		if err := h.graph.UpsertNodes(ctx, bucketID, j.nodes); err != nil {
			h.rollbackRebuild(storePath, backupPath)
			return res, fmt.Errorf("재구축: 노드 적재 실패 (잡 %s): %w", j.jobID, err)
		}
		// 지시 42 D-34: 간선도 다시 넣는다 (노드 적재 뒤 — 양 끝이 스토어에 있어야 함).
		if len(j.edges) > 0 {
			if err := h.graph.UpsertEdges(ctx, bucketID, j.edges); err != nil {
				h.rollbackRebuild(storePath, backupPath)
				return res, fmt.Errorf("재구축: 간선 적재 실패 (잡 %s): %w", j.jobID, err)
			}
			res.Edges += len(j.edges)
		}
		res.Jobs++
		res.Nodes += len(j.nodes)
	}

	// 검수 판정 결과를 다시 반영한다 (지시 31 D-21).
	// 승인(approved) 항목은 그 노드의 confidenceTag를 promoted_tag로 Promote한다.
	// 한계: 수정(edit)으로 바꾼 신뢰도 값은 review_item에 남지 않는다 — 태그만 복원된다.
	revRows, err := h.pool.Query(ctx,
		`SELECT target_gid, COALESCE(promoted_tag::text, 'EXTRACTED')
		 FROM review_item
		 WHERE bucket_id = $1 AND state = 'approved' AND target_kind = 'node'`, bucketID)
	if err != nil {
		h.rollbackRebuild(storePath, backupPath)
		return res, fmt.Errorf("재구축: 검수 항목 조회 실패: %w", err)
	}
	defer revRows.Close()

	for revRows.Next() {
		var gid, tag string
		if err := revRows.Scan(&gid, &tag); err != nil {
			revRows.Close()
			h.rollbackRebuild(storePath, backupPath)
			return res, fmt.Errorf("재구축: 검수 행 스캔 실패: %w", err)
		}
		// 승인 규칙: confidence 1.0 (지시 26 — 승인 시 신뢰도 1.0).
		if err := h.graph.Promote(ctx, bucketID, gid, tag, 1.0); err != nil {
			revRows.Close()
			h.rollbackRebuild(storePath, backupPath)
			return res, fmt.Errorf("재구축: 검수 반영 실패 (gid %s): %w", gid, err)
		}
		res.Promoted++
	}
	if err := revRows.Err(); err != nil {
		revRows.Close()
		h.rollbackRebuild(storePath, backupPath)
		return res, fmt.Errorf("재구축: 검수 순회 실패: %w", err)
	}

	// 지시 36 A3: 링크 기록 파일의 수동 링크를 다시 넣는다 (미리보기 노드 → 승인 반영 → 수동 링크 순).
	// 링크 기록 파일이 상태 원본이므로 재구축 시 이 파일에서 간선을 되살린다.
	links, skipped, err := h.readBucketLinks(bucketID)
	if err != nil {
		h.rollbackRebuild(storePath, backupPath)
		return res, fmt.Errorf("재구축: 링크 기록 읽기 실패: %w", err)
	}
	if len(links) > 0 {
		if err := h.graph.UpsertManualEdges(ctx, bucketID, links); err != nil {
			h.rollbackRebuild(storePath, backupPath)
			return res, fmt.Errorf("재구축: 수동 링크 반영 실패: %w", err)
		}
		res.Links = len(links)
	}
	res.SkippedLinks = skipped

	return res, nil
}

// readBucketLinks는 이 버킷의 링크 기록 파일에서 수동 링크를 읽어 간선 입력으로 환원한다 (지시 36 A3).
// 링크 기록 파일은 덧붙이기만 하는 원본이므로 여기서는 읽기만 한다.
// 반환: 간선 입력 목록, 형식이 깨진 줄 수, 오류.
func (h *Handler) readBucketLinks(bucketID string) ([]RebuildEdgeInput, int, error) {
	linksDir := h.linksDir
	if linksDir == "" {
		linksDir = defaultLinksDir
	}
	data, err := os.ReadFile(filepath.Join(linksDir, bucketID+".md"))
	if err != nil {
		if os.IsNotExist(err) {
			return nil, 0, nil // 링크 파일 없음 — 아무 링크도 없음
		}
		return nil, 0, err
	}
	edges := parseLinkLogEdges(string(data))
	return edges.edges, edges.skipped, nil
}

// linkLineParsed는 링크 기록 파일 한 줄의 파싱 결과다.
type linkLineParsed struct {
	edges   []RebuildEdgeInput
	skipped int
}

// parseLinkLogEdges는 링크 기록 파일 내용을 파싱해 간선 입력으로 환원한다 (지시 36 A3).
// 줄 형식: "- 링크: {소스} → {대상} ({유형}) — {노트}" 또는 시각 포함 형식.
// 형식이 깨진 줄은 건너뛰고 skipped에 센다.
func parseLinkLogEdges(content string) linkLineParsed {
	var out linkLineParsed
	for _, line := range strings.Split(content, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || !strings.HasPrefix(trimmed, "- 링크: ") {
			continue
		}
		rest := strings.TrimPrefix(trimmed, "- 링크: ")
		arrow := strings.Index(rest, " → ")
		if arrow < 0 {
			out.skipped++
			continue
		}
		src := strings.TrimSpace(rest[:arrow])
		rest = rest[arrow+len(" → "):]
		if src == "" {
			out.skipped++
			continue
		}
		var dst, linkType string
		if paren := strings.Index(rest, " ("); paren >= 0 {
			dst = strings.TrimSpace(rest[:paren])
			after := rest[paren+1:]
			if close := strings.Index(after, ")"); close > 0 {
				linkType = strings.TrimSpace(after[1:close])
			}
		} else if dash := strings.Index(rest, " — "); dash >= 0 {
			dst = strings.TrimSpace(rest[:dash])
		} else {
			dst = strings.TrimSpace(rest)
		}
		if dst == "" {
			out.skipped++
			continue
		}
		if linkType == "" {
			linkType = "LINKS_TO"
		}
		out.edges = append(out.edges, RebuildEdgeInput{
			SrcGID:   src,
			DstGID:   dst,
			EdgeType: linkType,
		})
	}
	return out
}

// restoreBackup은 보관본을 원래 이름으로 되돌린다 (오류 경로에서 사용).
func (h *Handler) restoreBackup(storePath, backupPath string) {
	if backupPath == "" {
		return
	}
	_ = os.Rename(backupPath, storePath)
}

// rollbackRebuild는 재구축 실패 시 새 스토어 파일을 치우고 보관본을 원래 이름으로 되돌린다.
func (h *Handler) rollbackRebuild(storePath, backupPath string) {
	if backupPath == "" {
		return
	}
	// 실패하며 생긴 새 파일을 치운다 (보관본 복원 전).
	_ = os.Remove(storePath)
	_ = os.Rename(backupPath, storePath)
}
