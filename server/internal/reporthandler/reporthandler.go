// Package reporthandler는 그래프 리포트 엔드포인트를 구현한다.
// 규격: API 명세 §4.4 — 그래프 리포트 데이터 (R-VIS-5, 부록 C N18 선택).
// 핵심 개념·서브시스템·놀라운 연결·추천 질문 대시보드 — 그래프 노드 기반 파생 데이터.
package reporthandler

import (
	"context"
	"encoding/json"
	"net/http"
	"sort"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/community"
	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
)

// Handler는 리포트 요청을 처리한다.
type Handler struct {
	pool        *pgxpool.Pool
	log         *logging.Logger
	graphStores GraphStore
}

// GraphStore는 리포트 파생용 노드 조회 인터페이스다. 구현체: graphstore.StoreManager.
// 지시 38 D-30: 놀라운 연결 계산에 간선이 필요해 ListEdges를 함께 받는다.
// 지시 431 (나): 노드 수 한 칸(nodeTotal)은 개요가 쓰는 GetStats 집계로 바꾼다 —
// 리포트는 버킷당 limit 200 조회라 노드 수만 개요의 전체 합계와 달랐다 (조사 406 D4 (나)).
type GraphStore interface {
	Query(ctx context.Context, bucketID, viewName string, params map[string]any) ([]graphstore.NodeResult, error)
	ListEdges(ctx context.Context, bucketID string) ([]graphstore.EdgeResult, error)
	GetStats(ctx context.Context, bucketID string) (*graphstore.Stats, error)
}

// New는 리포트 핸들러를 생성한다. graphStores는 선택 (nil이면 통계만).
func New(pool *pgxpool.Pool, log *logging.Logger, graphStores GraphStore) *Handler {
	return &Handler{pool: pool, log: log, graphStores: graphStores}
}

type reportResponse struct {
	KeyConcepts     []string       `json:"keyConcepts"`     // 핵심 개념 — 고신뢰 노드 라벨 상위
	Subsystems      []string       `json:"subsystems"`      // 서브시스템 — 노드 유형(커뮤니티) 분포
	SurprisingLinks []string       `json:"surprisingLinks"` // 놀라운 연결 — 서로 다른 커뮤니티를 잇는 간선 (지시 38 D-30)
	Questions       []string       `json:"questions"`       // 추천 질문 — LLM 필요, 미지원 (지시 38 D-30)
	Meta            map[string]any `json:"meta"`
}

// Report는 그래프 리포트 데이터를 반환한다 (GET /graph/report — R-VIS-5).
// 핵심 개념: 신뢰도 높은 노드 라벨. 서브시스템: 노드 유형 분포.
// 놀라운 연결: 서로 다른 커뮤니티를 잇는 간선을 그래프에서 계산한다 (지시 38 D-30).
// 추천 질문: LLM이 있어야 하므로 만들지 않는다 — 빈 배열 + meta.questionsSupported=false.
func (h *Handler) Report(w http.ResponseWriter, r *http.Request) {
	// 통계를 위해 버킷 수와 페이지 수 조회
	var bucketCount, wikiCount int
	if err := h.pool.QueryRow(r.Context(),
		"SELECT count(*) FROM bucket WHERE state = 'active'").Scan(&bucketCount); err != nil {
		h.log.Error("버킷 수 조회 실패 (리포트)", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	if err := h.pool.QueryRow(r.Context(),
		"SELECT count(*) FROM wiki_page").Scan(&wikiCount); err != nil {
		h.log.Error("위키 페이지 수 조회 실패 (리포트)", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	keyConcepts := []string{}
	subsystems := []string{}
	surprisingLinks := []string{}
	questions := []string{}
	nodeTotal := 0
	// 지시 277 — 통계 카드용: 계산에 쓴 간선 수·커뮤니티 수·고아 노드 수는
	// 이미 모은 값에서 센다 (스토어를 더 조회하지 않는다). 기본값 0.
	edgeTotal := 0
	communityCount := 0
	orphanCount := 0

	// 그래프 파생 — 활성 버킷의 노드 조회
	if h.graphStores != nil {
		// 지시 431 (나): 노드 수(nodeTotal)는 개요(workspacehandler GetStats)와 같은
		// 집계 — 버킷마다 GetStats 의 NodeCount 합이다. 버킷당 limit 200 조회 값은
		// 파생 계산(핵심 개념·커뮤니티)에만 쓴다 (조사 406 D4 (나)).
		rows, err := h.pool.Query(r.Context(),
			"SELECT id FROM bucket WHERE state = 'active' ORDER BY sort_order")
		if err == nil {
			bucketIDs := []string{}
			for rows.Next() {
				var id string
				if err := rows.Scan(&id); err == nil {
					bucketIDs = append(bucketIDs, id)
				}
			}
			rows.Close()

			for _, bucketID := range bucketIDs {
				if st, err := h.graphStores.GetStats(r.Context(), bucketID); err == nil {
					nodeTotal += int(st.NodeCount)
				}
			}

			type conceptCandidate struct {
				label      string
				confidence float64
			}
			candidates := []conceptCandidate{}
			typeCounts := map[string]int{}
			// 지시 38 D-30: 놀라운 연결 계산용 — 라벨·신뢰도 표기·커뮤니티 조회표.
			labelOf := map[string]string{}   // gid → 라벨
			confTagOf := map[string]string{} // gid → 신뢰도 표기
			allGIDs := []string{}            // 커뮤니티 계산 입력
			seenGID := map[string]bool{}

			for _, bucketID := range bucketIDs {
				results, err := h.graphStores.Query(r.Context(), bucketID, "all_nodes", map[string]any{
					"confidence": "all",
					"offset":     0,
					"limit":      200,
				})
				if err != nil {
					continue // 빈 스토어는 건너뜀
				}
				// 지시 431 (나): nodeTotal 은 위 GetStats 합으로 구한다 — 여기서는
				// 파생 계산(유형 분포·놀라운 연결) 입력만 모은다.
				for _, n := range results {
					typeCounts[n.Type]++
					if n.Label != "" {
						labelOf[n.GID] = n.Label
					}
					confTagOf[n.GID] = n.ConfidenceTag
					if !seenGID[n.GID] {
						seenGID[n.GID] = true
						allGIDs = append(allGIDs, n.GID)
					}
					if n.Confidence >= 0.8 && n.Label != "" {
						candidates = append(candidates, conceptCandidate{
							label:      n.Label,
							confidence: n.Confidence,
						})
					}
				}
			}

			// 커뮤니티 분할 (지시 16 Louvain) — 놀라운 연결의 '서로 다른 커뮤니티' 판정 기준.
			// 커뮤니티 계산은 선택이다: 실패하면 빈 맵이고, 그 경우 다른 커뮤니티 간선을
			// 판정할 수 없으므로 놀라운 연결은 비어 있다 (지어내지 않는다).
			rawEdges := collectEdges(h, r, bucketIDs)
			edgeTotal = len(rawEdges) // 지시 277 — 리포트 계산에 쓴 간선 수.
			communityOf := map[string]int{}
			if len(allGIDs) > 0 && len(allGIDs) <= community.MaxNodes {
				cEdges := make([]community.Edge, 0, len(rawEdges))
				for _, e := range rawEdges {
					cEdges = append(cEdges, community.Edge{Src: e.SrcGID, Dst: e.DstGID})
				}
				if cluster, err := community.Louvain(allGIDs, cEdges); err == nil {
					communityOf = cluster
				}
			}

			// 지시 277 — 커뮤니티 수는 서로 다른 커뮤니티 번호의 수, 고아 노드 수는
			// 모은 노드(gid) 중 간선의 어느 끝(SrcGID·DstGID — graphstore.EdgeResult)에도
			// 나오지 않는 것의 수다. 둘 다 리포트가 읽은 범위 안에서 센 값이다.
			communities := map[int]bool{}
			for _, c := range communityOf {
				communities[c] = true
			}
			communityCount = len(communities)
			edgeEnd := map[string]bool{}
			for _, e := range rawEdges {
				edgeEnd[e.SrcGID] = true
				edgeEnd[e.DstGID] = true
			}
			for _, gid := range allGIDs {
				if !edgeEnd[gid] {
					orphanCount++
				}
			}

			// 핵심 개념 — 신뢰도 순 상위 10개 (라벨 중복 제거)
			sort.Slice(candidates, func(i, j int) bool {
				return candidates[i].confidence > candidates[j].confidence
			})
			seen := map[string]bool{}
			for _, c := range candidates {
				if seen[c.label] || len(keyConcepts) >= 10 {
					continue
				}
				seen[c.label] = true
				keyConcepts = append(keyConcepts, c.label)
			}

			// 서브시스템 — 유형별 노드 수 내림차순 라벨
			type typeSize struct {
				name string
				size int
			}
			sizes := []typeSize{}
			for name, size := range typeCounts {
				sizes = append(sizes, typeSize{name, size})
			}
			sort.Slice(sizes, func(i, j int) bool {
				if sizes[i].size != sizes[j].size {
					return sizes[i].size > sizes[j].size
				}
				return sizes[i].name < sizes[j].name
			})
			for _, s := range sizes {
				subsystems = append(subsystems, s.name)
			}

			// 지시 38 D-30: 놀라운 연결 — LLM 없이 그래프에서 계산한다.
			// 서로 다른 커뮤니티를 잇는 간선을 고르고, 신뢰도 표기가 INFERRED인 것을
			// 먼저, 그다음 양 끝 차수 합이 작은 순으로 최대 10개.
			// 항목 형식: "라벨A — 라벨B (간선 유형)".
			surprisingLinks = surprisingLinksBetween(labelOf, confTagOf, communityOf, rawEdges)
		}
	}

	_ = json.NewEncoder(w).Encode(reportResponse{
		KeyConcepts:     keyConcepts,
		Subsystems:      subsystems,
		SurprisingLinks: surprisingLinks,
		Questions:       questions,
		Meta: map[string]any{
			"bucketCount": bucketCount,
			"wikiCount":   wikiCount,
			"nodeTotal":   nodeTotal,
			// 지시 277 — 통계 카드용 셋. 리포트가 읽은 범위 안에서 센 값이다.
			"edgeTotal":      edgeTotal,
			"communityCount": communityCount,
			"orphanCount":    orphanCount,
			"note": "핵심 개념·서브시스템·놀라운 연결은 그래프에서 계산한다. " +
				"추천 질문은 LLM이 있어야 하므로 아직 지원하지 않는다 (R-VIS-5, 지시 38 D-30)",
			"questionsSupported": false,
		},
	})
}

// collectEdges는 버킷들의 간선을 모은다. 실패한 스토어는 건너뛴다.
func collectEdges(h *Handler, r *http.Request, bucketIDs []string) []graphstore.EdgeResult {
	edges := []graphstore.EdgeResult{}
	if h.graphStores == nil {
		return edges
	}
	for _, bucketID := range bucketIDs {
		list, err := h.graphStores.ListEdges(r.Context(), bucketID)
		if err != nil {
			continue // 읽기 실패한 스토어는 건너뜀
		}
		edges = append(edges, list...)
	}
	return edges
}

// maxSurprisingLinks는 놀라운 연결 최대 개수다 (지시 38 D-30).
const maxSurprisingLinks = 10

// surprisingLinksBetween는 서로 다른 커뮤니티를 잇는 간선을 골라 문자열 목록으로 만든다.
//
// 규칙 (지시 38 D-30):
//   - 서로 다른 커뮤니티에 속한 두 노드를 잇는 간선만 후보.
//   - AMBIGUOUS 노드와 외부 참조는 제외 — 외부 참조는 간선 목록에 남아 있어도
//     라벨이 없으므로 라벨 없는 끝점은 후보에서 빠진다 (all_nodes가 외부 참조를 제외).
//   - 정렬: 신뢰도 표기가 INFERRED인 간선을 먼저, 그다음 양 끝 차수 합이 작은 순.
//   - 최대 10개. 항목 형식 "라벨A — 라벨B (간선 유형)".
//
// 커뮤니티 정보가 없으면(계산 실패) 후보를 판정할 수 없어 빈 목록을 돌려준다 — 지어내지 않는다.
func surprisingLinksBetween(
	labelOf, confTagOf map[string]string,
	communityOf map[string]int,
	rawEdges []graphstore.EdgeResult,
) []string {
	out := []string{}
	if len(communityOf) == 0 || len(rawEdges) == 0 {
		return out
	}

	// 양 끝 차수 — '차수 합이 작은 순' 정렬에 쓴다.
	degree := map[string]int{}
	for _, e := range rawEdges {
		degree[e.SrcGID]++
		degree[e.DstGID]++
	}

	type candidate struct {
		text      string
		inferred  bool
		degreeSum int
		srcOrder  int
	}
	cands := []candidate{}
	seen := map[string]bool{} // 같은 문장 중복 제거

	for i, e := range rawEdges {
		srcLabel, dstLabel := labelOf[e.SrcGID], labelOf[e.DstGID]
		if srcLabel == "" || dstLabel == "" {
			continue // 라벨 없음 — 외부 참조 또는 미해상 끝점
		}
		if confTagOf[e.SrcGID] == "AMBIGUOUS" || confTagOf[e.DstGID] == "AMBIGUOUS" {
			continue // 모호 노드는 놀라운 연결에 쓰지 않는다
		}
		srcComm, srcOK := communityOf[e.SrcGID]
		dstComm, dstOK := communityOf[e.DstGID]
		if !srcOK || !dstOK || srcComm == dstComm {
			continue // 같은 커뮤니티 또는 커뮤니티 미분류
		}

		edgeType := e.EdgeType
		if edgeType == "" {
			edgeType = "RELATED"
		}
		text := srcLabel + " — " + dstLabel + " (" + edgeType + ")"
		if seen[text] {
			continue
		}
		seen[text] = true

		cands = append(cands, candidate{
			text:      text,
			inferred:  confTagOf[e.SrcGID] == "INFERRED" || confTagOf[e.DstGID] == "INFERRED",
			degreeSum: degree[e.SrcGID] + degree[e.DstGID],
			srcOrder:  i,
		})
	}

	sort.SliceStable(cands, func(i, j int) bool {
		if cands[i].inferred != cands[j].inferred {
			return cands[i].inferred // INFERRED 우선
		}
		if cands[i].degreeSum != cands[j].degreeSum {
			return cands[i].degreeSum < cands[j].degreeSum // 차수 합 작은 순
		}
		return cands[i].srcOrder < cands[j].srcOrder
	})

	for _, c := range cands {
		if len(out) >= maxSurprisingLinks {
			break
		}
		out = append(out, c.text)
	}
	return out
}
