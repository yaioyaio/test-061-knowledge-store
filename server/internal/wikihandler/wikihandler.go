// Package wikihandler는 위키 엔드포인트를 구현한다.
// 규격: API 명세 §4.4 — 페이지 목록, 본문 조회, 생성 파이프라인 (F9).
// 위키 페이지는 그래프 커뮤니티에서 생성되는 파생물 (R-VIS-3).
// 본문 한도 1MiB (D6).
package wikihandler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/apitime"
	"github.com/yaioyaio/knowledge-studio/server/internal/community"
	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

const maxBodyBytes = 1024 * 1024 // 1MiB (D6)

// Handler는 위키 요청을 처리한다.
type Handler struct {
	pool *pgxpool.Pool
	log  *logging.Logger
	// graphStores는 위키 생성 시 그래프 노드 조회용 — nil이면 생성 불가.
	graphStores GraphStore
	// nodeWindow는 재생성이 노드를 따라 읽을 창 크기 (지시 118 D-104 결정 2).
	// 그래프 핸들러의 storeWindow(기본 5000)와 같은 숫자를 쓴다 — 창보다 많이
	// 있으면 같은 크기의 창을 밀어 가며 끝까지 읽는다. 테스트가 작게 바꿀 수
	// 있게 필드로 둔다 (지시 102 D-88의 SetStoreWindow와 같은 이유).
	nodeWindow int
}

// GraphStore는 위키 생성용 노드 조회 인터페이스다. 구현체: graphstore.StoreManager.
type GraphStore interface {
	Query(ctx context.Context, bucketID, viewName string, params map[string]any) ([]graphstore.NodeResult, error)
}

// New는 위키 핸들러를 생성한다. graphStores는 선택 (nil 허용).
func New(pool *pgxpool.Pool, log *logging.Logger, graphStores GraphStore) *Handler {
	return &Handler{pool: pool, log: log, graphStores: graphStores, nodeWindow: DefaultNodeWindow}
}

// DefaultNodeWindow는 위키 재생성이 노드를 따라 읽을 창 크기다 (지시 118 D-104).
// 그래프 핸들러의 DefaultStoreWindow(5000)와 같은 숫자다 — 두 곳의 창이 다르면
// 어느 쪽이 작은지 확인하는 비용이 생긴다.
const DefaultNodeWindow = 5000

// SetNodeWindow는 따라 읽기 창 크기를 주입한다 (지시 118 결정 2 테스트용).
// 0 이하이면 기본값을 유지한다.
func (h *Handler) SetNodeWindow(n int) {
	if n > 0 {
		h.nodeWindow = n
	}
}

type pageListItem struct {
	ID        string  `json:"id"`
	Slug      string  `json:"slug"`
	Title     string  `json:"title"`
	BucketID  *string `json:"bucketId,omitempty"`
	UpdatedAt string  `json:"updatedAt"`
	// CommunityID는 페이지가 만들어진 근거다 (지시 292 — wiki_page.community_id).
	// 커뮤니티 페이지는 "c"+번호(예: c3), 개념 페이지는 대표 노드의 gid.
	// 열이 NULL 이면 nil 이라 JSON 에서 null 로 나간다. 키는 항상 싣는다.
	CommunityID *string `json:"communityId"`
}

// ListPages는 위키 페이지 목록을 반환한다 (GET /wiki/pages — R-VIS-3).
// 위키 목록의 정렬 열은 title이고, 결정 키로 식별자를 덧붙인다.
// 예전에는 ORDER BY title ASC LIMIT 200 이 하드코딩돼 있었다 — 쪽 크기는
// 명세(기본 50, 최대 200)를 따르고, 그보다 크게 청하면 상한 200에서 멈춘다.
var wikiKeys = []pagination.Key{
	{Column: "title"},
	{Column: "id"},
}

func (h *Handler) ListPages(w http.ResponseWriter, r *http.Request) {
	limit, err := pagination.ParseLimit(r)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}

	page, err := pagination.ParseCursorWithLimit(r.URL.Query().Get("cursor"), limit, wikiKeys)
	if err != nil {
		h.writeBadRequest(w, r, err)
		return
	}

	where, whereArgs := page.Where()
	rows, err := h.pool.Query(r.Context(),
		`SELECT id, slug, title, bucket_id, community_id, generated_at
		 FROM wiki_page WHERE true`+where+`
		 ORDER BY `+page.OrderSQL()+`
		 LIMIT $`+strconv.Itoa(len(whereArgs)+1),
		append(append([]any{}, whereArgs...), page.FetchLimit())...)
	if err != nil {
		h.log.Error("위키 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	defer rows.Close()

	items := []pageListItem{}
	for rows.Next() {
		var p pageListItem
		var generatedAt time.Time
		if err := rows.Scan(&p.ID, &p.Slug, &p.Title, &p.BucketID, &p.CommunityID, &generatedAt); err != nil {
			h.log.Error("위키 행 스캔 실패", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		p.UpdatedAt = apitime.Format(generatedAt)
		items = append(items, p)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("위키 행 반복 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	hasMore := page.HasMore(len(items))

	// 초과분은 버린다 — 정한 건수만 돌려준다.
	if len(items) > page.Limit() {
		items = items[:page.Limit()]
	}

	// 커서는 이 쪽의 마지막 행(자른 뒤의 마지막)으로 만든다.
	// 초과분 행을 쓰면 그 행이 다음 쪽에서 빠진다.
	next := ""
	if hasMore && len(items) > 0 {
		last := items[len(items)-1]
		next = pagination.CursorOf(wikiKeys,
			[]string{last.Title, last.ID},
			[]bool{false, false})
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items":      items,
		"count":      len(items),
		"nextCursor": pagination.NilIfEmpty(next),
		"hasMore":    hasMore,
	})
}

// writeBadRequest는 쪽 나누기 요청 오류를 400(problem)으로 보낸다.
func (h *Handler) writeBadRequest(w http.ResponseWriter, _ *http.Request, cause error) {
	p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
	switch {
	case errors.Is(cause, pagination.ErrBadLimit):
		p.Detail = "limit은 1 이상의 정수여야 합니다."
	case errors.Is(cause, pagination.ErrBadCursor):
		p.Detail = "cursor를 해석할 수 없습니다."
	default:
		p.Detail = "목록 요청을 해석할 수 없습니다."
	}
	problem.Write(w, p)
}

type pageDetail struct {
	ID        string  `json:"id"`
	Slug      string  `json:"slug"`
	Title     string  `json:"title"`
	BucketID  *string `json:"bucketId,omitempty"`
	Body      string  `json:"bodyMarkdown"`
	UpdatedAt string  `json:"updatedAt"`
	// CommunityID는 페이지가 만들어진 근거다 (지시 292 — wiki_page.community_id).
	// 목록 항목(pageListItem)과 같은 뜻·같은 값. 열이 NULL 이면 JSON 에서 null.
	CommunityID *string `json:"communityId"`
}

// GetPage는 위키 페이지 본문을 반환한다 (GET /wiki/pages/{slug}).
func (h *Handler) GetPage(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")

	var p pageDetail
	var generatedAt time.Time
	err := h.pool.QueryRow(r.Context(),
		`SELECT id, slug, title, bucket_id, community_id, body_markdown, generated_at
		 FROM wiki_page WHERE slug = $1`, slug).
		Scan(&p.ID, &p.Slug, &p.Title, &p.BucketID, &p.CommunityID, &p.Body, &generatedAt)
	if err != nil {
		// 지시 112 D-98 3번: 일반 대상 없음은 not-found 다 —
		// validation-failed 는 명세 표에서 400 에 속한다.
		problem.Write(w, problem.New(problem.CodeNotFound, http.StatusNotFound))
		return
	}
	p.UpdatedAt = apitime.Format(generatedAt)

	// 본문 한도 방어 (D6) — 초과분은 자르지 않고 경고만
	if len(p.Body) > maxBodyBytes {
		h.log.Error("위키 본문 한도 초과", nil)
	}

	_ = json.NewEncoder(w).Encode(p)
}

// ── 위키 생성 파이프라인 (F9, R-VIS-3) ────────────────────────────────────

// GenerateRequest는 위키 생성 요청이다.
type GenerateRequest struct {
	BucketID string `json:"bucketId"` // 생략 시 전체 버킷
}

// Generate는 그래프에서 마크다운 위키를 생성한다 (POST /wiki/generate — F9).
// 커뮤니티 단위 페이지 + 개념 페이지 구조. 위키는 파생물(P1) — 동일 slug는 upsert.
// 위키 내부 링크는 gid 참조로 해석된다 (R-ID-1).
// 그래프 갱신 시 자동 재생성 대상이 된다 (지시 12-B).
// 생성 로직은 GenerateForBucket 서비스 함수로 분리 — 수동 생성과 자동 재생성이 같은 경로를 쓴다.
func (h *Handler) Generate(w http.ResponseWriter, r *http.Request) {
	var req GenerateRequest
	// 본문이 없어도 전체 생성 허용
	if r.ContentLength > 0 {
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
			return
		}
	}

	if h.graphStores == nil {
		p := problem.New(problem.CodeStoreUnavailable, http.StatusServiceUnavailable)
		p.Detail = "그래프 스토어 미연동 — 위키를 생성할 수 없습니다."
		problem.Write(w, p)
		return
	}

	// 대상 버킷 목록
	bucketIDs := []string{}
	if req.BucketID != "" {
		var exists bool
		if err := h.pool.QueryRow(r.Context(),
			"SELECT EXISTS(SELECT 1 FROM bucket WHERE id = $1 AND state = 'active')",
			req.BucketID).Scan(&exists); err != nil || !exists {
			problem.Write(w, problem.New(problem.CodeBucketNotFound, http.StatusNotFound))
			return
		}
		bucketIDs = append(bucketIDs, req.BucketID)
	} else {
		rows, err := h.pool.Query(r.Context(),
			"SELECT id FROM bucket WHERE state = 'active' ORDER BY sort_order")
		if err != nil {
			h.log.Error("버킷 목록 조회 실패 (위키 생성)", err)
			problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
			return
		}
		defer rows.Close()
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err == nil {
				bucketIDs = append(bucketIDs, id)
			}
		}
	}

	generated := 0
	pages := []string{}

	for _, bucketID := range bucketIDs {
		count, slugs, err := h.GenerateForBucket(r.Context(), bucketID)
		if err != nil {
			// 스토어 없음/빈 스토어는 건너뜀
			h.log.Error("위키 생성 노드 조회 실패", err)
			continue
		}
		generated += count
		pages = append(pages, slugs...)
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"generated": generated,
		"pages":     pages,
		"meta": map[string]any{
			"note": "위키는 파생물(P1) — 직접 편집하지 않고 원본 노트에서 수정. 그래프 갱신 시 재생성 (R-VIS-3)",
		},
	})
}

// queryAllNodes는 버킷의 노드를 창 크기만큼씩 끝까지 따라 읽는다
// (지시 118 D-104 결정 2·3). 정렬은 all_nodes 뷰의 ORDER BY n.gid ASC 하나다 —
// 창 경계가 겹치지 않게 오프셋을 창 크기만큼 미는 식이다.
//
// 결정 3: 도중 조회가 실패하면 오류를 반환한다 — 호출자는 이 오류를 받으면
// 아무것도 쓰지/지우지 않는다. 뷰가 오프셋을 무시해 같은 행을 다시 돌려주면
// (앞 행과 같은 gid) 중복으로 보고 같은 이유로 중단한다.
func (h *Handler) queryAllNodes(ctx context.Context, bucketID string) ([]graphstore.NodeResult, error) {
	window := h.nodeWindow
	if window <= 0 {
		window = DefaultNodeWindow
	}

	all := []graphstore.NodeResult{}
	offset := 0
	for {
		page, err := h.graphStores.Query(ctx, bucketID, "all_nodes", map[string]any{
			"confidence": "all",
			"offset":     offset,
			"limit":      window,
		})
		if err != nil {
			// 결정 3 — 따라 읽기 도중 실패: 불완전한 집합으로 계속하지 않는다.
			return nil, err
		}
		if len(page) == 0 {
			break // 끝
		}
		// 오프셋 미지원 스토어(훅 등)가 같은 행을 반복 돌려주면 중복이다 —
		// 무한 루프와 잘못된 집합을 막는다.
		if len(all) > 0 && page[0].GID == all[len(all)-1].GID {
			return nil, errors.New("wikihandler: 노드 따라 읽기 중복 감지 — 오프셋 미지원 스토어")
		}
		all = append(all, page...)
		if len(page) < window {
			break // 마지막 창
		}
		offset += window
		// 안전판: 창을 100번 넘게 타도 못 끝내면 중단한다 (무한 루프 방지 —
		// 정상에서는 노드 수/창 + 1번 만에 끝난다).
		if offset > 100*window {
			return nil, errors.New("wikihandler: 노드 따라 읽기 상한 초과 — 끝을 못 찾음")
		}
	}
	return all, nil
}

// GenerateForBucket은 특정 버킷의 위키를 생성하거나 갱신한다 (지시 12-B).
// 커뮤니티 페이지 + 개념 페이지를 생성하고, 생성된 페이지 수와 슬러그 목록을 반환한다.
// 수동 생성(Generate)과 자동 재생성 트리거가 모두 이 함수를 호출한다.
// 지시 13: 커뮤니티 페이지는 Louvain 클러스터링 결과를 사용한다.
// 지시 15-A: 생성 성공 시 같은 버킷의 고아 페이지를 정리한다.
func (h *Handler) GenerateForBucket(ctx context.Context, bucketID string) (int, []string, error) {
	if h.graphStores == nil {
		return 0, nil, errors.New("그래프 스토어 미연동")
	}

	// 지시 118 D-104 결정 2: 버킷의 노드를 전부 읽는다 — 창(nodeWindow)만큼씩
	// 끝까지 따라 읽는다. 예전에는 limit 200 한 번이었어서, 노드가 200개를
	// 넘으면 처음 200개에 들지 못한 노드 쪽 페이지가 다음 재생성에서 '고아'로
	// 판정돼 지워졌다 (문서를 빨리 많이 올리는 회차에서만 나는 간헐 실패의 원인).
	// 결정 3: 따라 읽기 도중 조회가 실패하거나 중간에 끊기면 아무것도 지우지
	// 않고 끝낸다 — 불완전한 집합으로 고아 정리를 하면 멀쩡한 페이지가 사라진다.
	results, err := h.queryAllNodes(ctx, bucketID)
	if err != nil {
		return 0, nil, err
	}
	if len(results) == 0 {
		return 0, []string{}, nil
	}

	// 위키 페이지 쓰기(업서트·고아 정리)는 한 트랜잭션으로 묶는다 (지시 112 D-98 2번):
	// 조회자가 '전부 지워진 중간 상태'를 보지 못한다. 실패하면 롤백되어
	// 기존 페이지가 그대로 남는다. 그래프 조회(읽기)는 트랜잭션 밖이다.
	tx, err := h.pool.Begin(ctx)
	if err != nil {
		return 0, nil, err
	}
	defer tx.Rollback(ctx)

	generated := 0
	pages := []string{}

	// 간선 수집 (neighbors 뷰)
	nodeGIDs := []string{}
	edges := []community.Edge{}
	for _, n := range results {
		nodeGIDs = append(nodeGIDs, n.GID)
		neighbors, err := h.graphStores.Query(ctx, bucketID, "neighbors", map[string]any{
			"gid":   n.GID,
			"limit": 50,
		})
		if err == nil {
			for _, neighbor := range neighbors {
				edges = append(edges, community.Edge{Src: n.GID, Dst: neighbor.GID})
			}
		}
	}

	// Louvain 클러스터링
	cluster, err := community.Louvain(nodeGIDs, edges)
	if err != nil {
		if err == community.ErrTooManyNodes {
			// 노드 수 초과 — 유형 분포로 대체
			return h.generateForBucketByType(ctx, tx, bucketID, results)
		}
		return 0, nil, err
	}

	// 커뮤니티 페이지 — 클러스터링 결과별 1개
	byCluster := map[int][]WikiNode{}
	for _, n := range results {
		wn := WikiNode{GID: n.GID, Label: n.Label, Type: n.Type}
		comm := cluster[n.GID]
		byCluster[comm] = append(byCluster[comm], wn)
	}
	for commNum, group := range byCluster {
		slug := "wiki-" + slugify(bucketID) + "-c" + strconv.Itoa(commNum)
		title := "커뮤니티 " + strconv.Itoa(commNum) + " (버킷)"
		body := buildClusterPage(bucketID, commNum, group)
		communityID := "c" + strconv.Itoa(commNum)
		if err := h.upsertPage(ctx, tx, slug, title, body, bucketID, communityID); err != nil {
			h.log.Error("위키 페이지 upsert 실패", err)
			continue
		}
		generated++
		pages = append(pages, slug)
	}

	// 개념 페이지 — 노드마다 하나 (지시 120 D-106 결정 1).
	// 라벨 중복은 하나만 — 같은 라벨이 여럿이면 gid가 가장 작은 노드를 대표로 삼는다.
	// 개수 상한은 없다 — 문서에 상한이 없고, 어떤 상한이든 경계에서 페이지가
	// 뜻 없이 사라지는 문제가 남으며, 위키 목록은 이미 페이지네이션이 있다 (지시 97).
	if err := h.upsertConceptPages(ctx, tx, bucketID, results); err != nil {
		return 0, nil, err
	}
	// 개념 페이지 슬러그를 페이지 목록에 더한다.
	conceptSlugs := h.conceptPageSlugs(bucketID, results)
	pages = append(pages, conceptSlugs...)
	generated += len(conceptSlugs)

	// 지시 15-A: 생성 성공 시 같은 버킷의 고아 페이지 정리
	// 생성된 페이지 수가 0이면 정리하지 않음 (그래프가 일시적으로 비어 보일 때 위키가 통째로 사라지는 것 방지)
	if generated > 0 {
		if err := h.cleanupOrphanPages(ctx, tx, bucketID, pages); err != nil {
			// 결정 4: 고아 정리 실패도 전체를 실패로 끝낸다 — 롤백.
			return 0, nil, err
		}
	}

	// 지시 112 D-98 2번: 업서트와 정리를 한 커밋으로 끝낸다 — 조회는
	// '전부 반영된 상태' 또는 '변경 전 상태' 중 하나만 본다.
	if err := tx.Commit(ctx); err != nil {
		return 0, nil, err
	}

	return generated, pages, nil
}

// cleanupOrphanPages는 같은 버킷의 고아 페이지를 정리한다 (지시 15-A).
// 이번 생성 결과의 slug 집합에 없는 같은 bucket_id 행을 삭제한다.
// bucket_id가 NULL인 행이나 다른 버킷 행은 건드리지 않는다.
// 지시 112 D-98 2번: 업서트와 같은 트랜잭션(tx)에서 실행한다 — 호출자가 커밋한다.
func (h *Handler) cleanupOrphanPages(ctx context.Context, tx pgx.Tx, bucketID string, currentSlugs []string) error {
	if len(currentSlugs) == 0 {
		return nil
	}

	// 현재 slug 집합을 SQL WHERE IN 조건으로 변환
	// pgx는 []string을 직접 사용할 수 없으므로 문자열.Join으로 변환
	slugList := make([]string, len(currentSlugs))
	copy(slugList, currentSlugs)

	// 같은 버킷의 페이지 중 현재 slug 집합에 없는 것을 삭제
	// bucket_id가 NULL인 행은 건드리지 않음 (IS NOT NULL 조건)
	_, err := tx.Exec(ctx,
		`DELETE FROM wiki_page
		 WHERE bucket_id = $1
		   AND bucket_id IS NOT NULL
		   AND slug <> ALL($2::text[])`,
		bucketID, slugList)
	return err
}

// upsertPage는 위키 페이지를 생성 또는 갱신한다 (동일 slug).
// 지시 112 D-98 2번: 쓰기 전용이라 받은 트랜잭션(tx)에서 실행한다 —
// 기존 페이지 확인(읽기)도 같은 트랜잭션에서 해야 커밋 전 상태를 볼 수 있다.
func (h *Handler) upsertPage(ctx context.Context, tx pgx.Tx, slug, title, body, bucketID, communityID string) error {
	// 기존 페이지 확인 — 있으면 갱신, 없으면 생성
	var existingID string
	err := tx.QueryRow(ctx,
		"SELECT id FROM wiki_page WHERE slug = $1", slug).Scan(&existingID)

	if err == nil {
		_, err = tx.Exec(ctx,
			`UPDATE wiki_page SET title = $2, body_markdown = $3,
			 community_id = $4, generated_at = now()
			 WHERE slug = $1`, slug, title, body, communityID)
		return err
	}
	if err != pgx.ErrNoRows {
		return err
	}

	id := ulid.Prefix("wkp", ulid.New())
	_, err = tx.Exec(ctx,
		`INSERT INTO wiki_page (id, slug, bucket_id, community_id, title, body_markdown, generated_at)
		 VALUES ($1, $2, $3, $4, $5, $6, now())`,
		id, slug, bucketID, communityID, title, body)
	return err
}

// WikiNode는 위키 생성용 노드 요약이다.
type WikiNode struct {
	GID   string `json:"gid"`
	Label string `json:"label"`
	Type  string `json:"type"`
}

// slugify는 슬러그 가능 문자로 변환한다 (스키마 제약: [a-z0-9가-힣._/-]).
func slugify(s string) string {
	out := make([]rune, 0, len(s))
	for _, r := range strings.ToLower(s) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9',
			r >= '가' && r <= '힣', r == '.', r == '_', r == '-', r == '/':
			out = append(out, r)
		default:
			out = append(out, '-')
		}
	}
	result := strings.Trim(string(out), "-")
	if result == "" {
		result = "page"
	}
	return result
}

// buildCommunityPage는 커뮤니티(유형) 페이지 본문을 생성한다.
// 노드 수 초과 시 폴백 — 유형 분포 방식.
func buildCommunityPage(bucketID, nodeType string, group []WikiNode) string {
	var sb strings.Builder
	sb.WriteString("# ")
	sb.WriteString(nodeType)
	sb.WriteString("\n\n이 커뮤니티는 버킷 `")
	sb.WriteString(bucketID)
	sb.WriteString("`의 `")
	sb.WriteString(nodeType)
	sb.WriteString("` 노드 ")
	sb.WriteString(strconv.Itoa(len(group)))
	sb.WriteString("건으로 구성된다.\n\n## 구성원\n\n")
	for _, n := range group {
		sb.WriteString("- [")
		sb.WriteString(n.Label)
		sb.WriteString("](")
		sb.WriteString(slugify(n.GID))
		sb.WriteString(") — `")
		sb.WriteString(n.GID)
		sb.WriteString("`\n")
	}
	sb.WriteString("\n> 위키는 파생물입니다 — 원본 노트에서 수정하세요 (P1, R-VIS-3).\n")
	return sb.String()
}

// buildClusterPage는 커뮤니티(클러스터) 페이지 본문을 생성한다 (지시 13).
// Louvain 클러스터링 결과 기반.
func buildClusterPage(bucketID string, commNum int, group []WikiNode) string {
	var sb strings.Builder
	sb.WriteString("# 커뮤니티 ")
	sb.WriteString(strconv.Itoa(commNum))
	sb.WriteString("\n\n이 커뮤니티는 버킷 `")
	sb.WriteString(bucketID)
	sb.WriteString("`의 노드 ")
	sb.WriteString(strconv.Itoa(len(group)))
	sb.WriteString("건으로 구성된다 (Louvain 클러스터링).\n\n## 구성원\n\n")
	for _, n := range group {
		sb.WriteString("- [")
		sb.WriteString(n.Label)
		sb.WriteString("](")
		sb.WriteString(slugify(n.GID))
		sb.WriteString(") — `")
		sb.WriteString(n.GID)
		sb.WriteString("`\n")
	}
	sb.WriteString("\n> 위키는 파생물입니다 — 원본 노트에서 수정하세요 (P1, R-VIS-3).\n")
	return sb.String()
}

// generateForBucketByType은 유형 분포 방식으로 위키를 생성한다 (폴백).
// 노드 수 초과 시 기존 방식 — 커뮤니티 페이지는 유형별 1개.
func (h *Handler) generateForBucketByType(ctx context.Context, tx pgx.Tx, bucketID string, results []graphstore.NodeResult) (int, []string, error) {
	generated := 0
	pages := []string{}

	// 커뮤니티 페이지 — 노드 유형별 1개
	byType := map[string][]WikiNode{}
	for _, n := range results {
		wn := WikiNode{GID: n.GID, Label: n.Label, Type: n.Type}
		byType[wn.Type] = append(byType[wn.Type], wn)
	}
	for nodeType, group := range byType {
		slug := "wiki-" + slugify(bucketID) + "-" + slugify(nodeType)
		title := nodeType + " (버킷)"
		body := buildCommunityPage(bucketID, nodeType, group)
		if err := h.upsertPage(ctx, tx, slug, title, body, bucketID, "c-"+slugify(nodeType)); err != nil {
			h.log.Error("위키 페이지 upsert 실패", err)
			continue
		}
		generated++
		pages = append(pages, slug)
	}

	// 개념 페이지 — 노드마다 하나 (지시 120 D-106 결정 1·2 — 같은 함수 사용).
	if err := h.upsertConceptPages(ctx, tx, bucketID, results); err != nil {
		return 0, nil, err
	}
	conceptSlugs := h.conceptPageSlugs(bucketID, results)
	pages = append(pages, conceptSlugs...)
	generated += len(conceptSlugs)

	return generated, pages, nil
}

// buildConceptPage는 개념 페이지 본문을 생성한다.
func buildConceptPage(bucketID string, n WikiNode) string {
	var sb strings.Builder
	sb.WriteString("# ")
	sb.WriteString(n.Label)
	sb.WriteString("\n\n- **유형:** `")
	sb.WriteString(n.Type)
	sb.WriteString("`\n- **gid:** `")
	sb.WriteString(n.GID)
	sb.WriteString("`\n- **버킷:** `")
	sb.WriteString(bucketID)
	sb.WriteString("`\n\n> 위키는 파생물입니다 — 원본 노트에서 수정하세요 (P1, R-VIS-3).\n")
	return sb.String()
}

// conceptPageNodes는 개념 페이지의 대표 노드 목록을 고른다 (지시 120 D-106 결정 1·2).
// 결정 1: 노드마다 하나, 개수 상한은 없다. 라벨 중복은 하나만 — 같은 라벨이 여럿이면
// gid가 가장 작은 노드를 대표로 삼는다. gid 오름차순으로 먼저 정렬하므로 입력 순서와
// 무관하게 같은 결과를 낸다(결정적).
// 결정 2: 대표를 고르는 논리는 이 한 곳에 모았다 — 슬러그 목록과 본문 쓰기가
// 서로 다른 대표를 고르지 않는다.
func (h *Handler) conceptPageNodes(bucketID string, results []graphstore.NodeResult) []WikiNode {
	// gid 오름차순 정렬 — 결정적 대표 선물의 전제.
	sorted := make([]graphstore.NodeResult, len(results))
	copy(sorted, results)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].GID < sorted[j].GID })

	seen := map[string]bool{}
	out := []WikiNode{}
	for _, n := range sorted {
		wn := WikiNode{GID: n.GID, Label: n.Label, Type: n.Type}
		if seen[wn.Label] {
			continue
		}
		seen[wn.Label] = true
		out = append(out, wn)
	}
	return out
}

// conceptPageSlugs는 개념 페이지 슬러그 목록을 반환한다 (지시 120 D-106 결정 1·2).
func (h *Handler) conceptPageSlugs(bucketID string, results []graphstore.NodeResult) []string {
	slugs := []string{}
	for _, wn := range h.conceptPageNodes(bucketID, results) {
		slugs = append(slugs, conceptSlug(bucketID, wn.GID))
	}
	return slugs
}

// conceptSlug는 개념 페이지 슬러그를 만든다.
func conceptSlug(bucketID, gid string) string {
	return "wiki-" + slugify(bucketID) + "-node-" + slugify(gid)
}

// upsertConceptPages는 개념 페이지를 묶음으로 upsert한다 (지시 120 D-106 결정 3·4).
// 결정 3: 쓰기는 묶음으로 보낸다 — 노드 5000개에서 문장 5000번 왕복을 하지 않는다.
// 결정 4: upsert나 고아 정리가 하나라도 실패하면 그 재생성 전체를 실패로 끝낸다 (롤백).
// 대표 선별은 conceptPageNodes 한 곳에 있다 (결정 2).
func (h *Handler) upsertConceptPages(ctx context.Context, tx pgx.Tx, bucketID string, results []graphstore.NodeResult) error {
	rows := []struct {
		slug  string
		title string
		body  string
		gid   string
	}{}
	for _, wn := range h.conceptPageNodes(bucketID, results) {
		rows = append(rows, struct {
			slug  string
			title string
			body  string
			gid   string
		}{
			slug:  conceptSlug(bucketID, wn.GID),
			title: wn.Label,
			body:  buildConceptPage(bucketID, wn),
			gid:   wn.GID,
		})
	}

	if len(rows) == 0 {
		return nil
	}

	// 묶음 upsert — 여러 행을 한 문장으로 (지시 120 결정 3).
	// INSERT ... ON CONFLICT (slug) DO UPDATE — 기존 upsertPage의 의미 유지:
	// 같은 슬러그면 제목·본문·생성 시각 갱신, 없으면 삽입.
	// 값 플레이스홀더: ($1,$2,$3,$4,$5,now()),($6,$7,$8,$9,$10,now()),...
	values := make([]any, 0, len(rows)*5)
	placeholders := make([]string, 0, len(rows))
	for i, r := range rows {
		base := i*5 + 1
		placeholders = append(placeholders,
			fmt.Sprintf("($%d,$%d,$%d,$%d,$%d,now())", base, base+1, base+2, base+3, base+4))
		id := ulid.Prefix("wkp", ulid.New())
		// id, slug, bucket_id, community_id(=gid), title, body_markdown
		values = append(values, id, r.slug, bucketID, r.gid, r.title, r.body)
	}
	// placeholder에는 5개인데 values에는 6개 — 수정: placeholder를 6개로.
	// 다시 만들기.
	values = values[:0]
	placeholders = placeholders[:0]
	for i, r := range rows {
		base := i*6 + 1
		placeholders = append(placeholders,
			fmt.Sprintf("($%d,$%d,$%d,$%d,$%d,$%d,now())", base, base+1, base+2, base+3, base+4, base+5))
		id := ulid.Prefix("wkp", ulid.New())
		values = append(values, id, r.slug, bucketID, r.gid, r.title, r.body)
	}

	query := fmt.Sprintf(`
		INSERT INTO wiki_page (id, slug, bucket_id, community_id, title, body_markdown, generated_at)
		VALUES %s
		ON CONFLICT (slug) DO UPDATE SET
			title = EXCLUDED.title,
			body_markdown = EXCLUDED.body_markdown,
			generated_at = now()
	`, strings.Join(placeholders, ","))

	if _, err := tx.Exec(ctx, query, values...); err != nil {
		// 결정 4: upsert 실패는 전체를 실패로 끝낸다.
		return err
	}
	return nil
}
