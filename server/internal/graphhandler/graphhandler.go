// Package graphhandler는 소비 계층 엔드포인트를 구현한다.
// 규격: API 명세 §4.3 (검색), §4.4 (노드·그래프 조회)
// 핵심: 검색은 파사드 fan-out + 병합 (R-SEA-1/2/5)
package graphhandler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/yaioyaio/knowledge-studio/server/internal/community"
	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/pagination"
	"github.com/yaioyaio/knowledge-studio/server/internal/pathparam"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
	"github.com/yaioyaio/knowledge-studio/server/internal/searchscore"
	"github.com/yaioyaio/knowledge-studio/server/internal/sourcefile"
)

// Handler는 검색·노드·그래프 라우트를 처리한다.
type Handler struct {
	stores       *graphstore.StoreManager
	log          *logging.Logger
	bucketSvc    BucketService    // 버킷 목록 조회 (스토어 키 → 이름 매핑)
	wikiTrigger  WikiTrigger      // 위키 자동 재생성 트리거 (지시 12-B) — nil이면 트리거 안 함
	migStatus    MigrationStatus  // 진행 중 마이그레이션 확인 (지시 32 D-26) — nil이면 false
	edgeWriter   EdgeWriter       // 수동 링크 간선 쓰기 (지시 36 A2) — nil이면 기본(스토어 매니저)
	sourceReader SourceFileReader // 원본 파일 읽기 (지시 44 D-37) — nil이면 컨텍스트 없음
	// linksDir은 링크 기록 파일 루트 — 비어 있으면 기본값("ws-local/links").
	// 지시 53 결함 수정: 조립(assembly.go)이 주입한 루트를 쓴다. 예전 코드는
	// 하드코딩 상수만 봐서, 실제 작업 폴더 대신 다른 루트를 주입한 서버에서도
	// 항상 기본 폴더에 링크를 썼다(백업 범위·완전 삭제 보관과 어긋남).
	linksDir string
	// storeWindow는 스토어에서 한 번에 읽는 창 크기다 (지시 102 D-88).
	// 응답 쪽 크기(최대 200)와 별개다. 테스트가 작게 바꿀 수 있어야 한다.
	storeWindow int
}

// EdgeWriter는 수동 링크 간선 쓰기 인터페이스다 (지시 36 A2).
// 기본 구현은 graphstore.StoreManager.UpsertManualEdges이고,
// 테스트는 실패 주입 스텁을 넣는다. 지시 32의 간선 쓰기 패턴을 재사용한다.
type EdgeWriter interface {
	UpsertManualEdges(ctx context.Context, bucketID string, edges []graphstore.ManualEdgeInput) error
}

// SourceFileReader는 원본 파일 읽기 인터페이스다 (지시 44 D-37).
// 구현체: sourcefile.Reader — 테스트는 스텁을 넣는다.
type SourceFileReader interface {
	FindSourceFile(source string) (string, error)
	ReadSourceFile(absPath string) ([]byte, error)
	FindExcerptContext(data []byte, excerpt string) (before, after string, truncBefore, truncAfter bool, err error)
}

// MigrationStatus는 진행 중 마이그레이션 확인 인터페이스다 (지시 32 D-26).
// 구현체: 마이그레이션 핸들러·실행기 — 검색 시 transitioning 판정에 쓴다.
type MigrationStatus interface {
	// HasInProgress는 진행 중(pending/running) 마이그레이션이 있으면 true.
	HasInProgress(ctx context.Context) bool
	// InProgressID는 진행 중 마이그레이션의 id를 반환한다 (지시 284 — 행 없으면 "", false).
	InProgressID(ctx context.Context) (string, bool)
}

// WikiTrigger는 위키 자동 재생성 요청 인터페이스다. 구현체: wikitrigger.Trigger.
type WikiTrigger interface {
	Request(bucketID string)
}

// BucketService는 버킷 메타데이터 조회 인터페이스다.
// 구현체는 PostgreSQL 기반 (착수 2단계 스키마) — 여기서는 인터페이스만.
type BucketService interface {
	// ListBuckets는 활성 버킷 목록을 반환한다.
	ListBuckets(ctx interface{ Done() <-chan struct{} }) ([]BucketInfo, error)
	// BucketName은 버킷 ID로 이름을 조회한다.
	BucketName(bucketID string) string
}

// BucketInfo는 버킷 요약이다.
type BucketInfo struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	SortOrder int    `json:"sortOrder"` // R-SEA-2 버킷 우선순위
}

// 지시 102 D-88 — 스토어 조회 창 상수. 스토어에서 한 번에 읽는 최대 건수다.
// 응답 쪽 크기(pagination.MaxLimit = 200)와 별개다. 단일 사용자 그래프에서 한
// 노드의 이웃이나 한 검색어의 결과가 5000을 넘는 일은 드물고, 넘어도 메모리
// 정렬 비용이 작다. 테스트가 작게 바꿀 수 있어야 한다 — 핸들러 필드로 둔다.
const DefaultStoreWindow = 5000

// New는 그래프 핸들러를 만든다.
func New(stores *graphstore.StoreManager, log *logging.Logger, bucketSvc BucketService, wikiTrigger WikiTrigger) *Handler {
	return &Handler{stores: stores, log: log, bucketSvc: bucketSvc, wikiTrigger: wikiTrigger, storeWindow: DefaultStoreWindow}
}

// SetStoreWindow는 스토어 조회 창 크기를 주입한다 (지시 102 D-88 테스트용).
// 0 이하이면 기본값을 유지한다.
func (h *Handler) SetStoreWindow(n int) {
	if n > 0 {
		h.storeWindow = n
	}
}

// SetMigrationStatus는 진행 중 마이그레이션 확인기를 주입한다 (지시 32 D-26).
func (h *Handler) SetMigrationStatus(m MigrationStatus) { h.migStatus = m }

// SetEdgeWriter는 수동 링크 간선 쓰기기를 주입한다 (지시 36 A2 테스트 주입용).
func (h *Handler) SetEdgeWriter(w EdgeWriter) { h.edgeWriter = w }

// SetSourceReader는 원본 파일 읽기를 주입한다 (지시 44 D-37 테스트 주입용).
func (h *Handler) SetSourceReader(r SourceFileReader) { h.sourceReader = r }

// SetLinksDir은 링크 기록 파일 루트를 주입한다 (지시 53 결함 수정).
// 빈 값은 무시한다 — 기본 루트를 유지한다.
func (h *Handler) SetLinksDir(dir string) {
	if dir != "" {
		h.linksDir = dir
	}
}

// linkDir은 링크 기록 디렉터리를 돌려준다 — 주입값이 없으면 기본값.
func (h *Handler) linkDir() string {
	if h.linksDir != "" {
		return h.linksDir
	}
	return defaultLinksDir
}

// upsertManualLink는 수동 링크 간선을 스토어에 쓴다.
// edgeWriter가 주입되면 그걸 쓰고, 없으면 기본 스토어 매니저를 쓴다.
func (h *Handler) upsertManualLink(ctx context.Context, bucketID string, edges []graphstore.ManualEdgeInput) error {
	if h.edgeWriter != nil {
		return h.edgeWriter.UpsertManualEdges(ctx, bucketID, edges)
	}
	return h.stores.UpsertManualEdges(ctx, bucketID, edges)
}

// SetWikiTrigger는 위키 트리거를 주입한다 (순환 의존 방지 — 생성 후 주입).
func (h *Handler) SetWikiTrigger(t WikiTrigger) {
	h.wikiTrigger = t
}

// ── 검색 (API 명세 §4.3) ──────────────────────────────────────────────────

// SearchResponse는 검색 응답이다 (API 명세 §4.3 응답 형식).
type SearchResponse struct {
	Items      []SearchItem `json:"items"`
	NextCursor *string      `json:"nextCursor"`
	HasMore    bool         `json:"hasMore"`
	Meta       SearchMeta   `json:"meta"`
}

// SearchItem은 검색 결과 항목이다.
type SearchItem struct {
	GID           string  `json:"gid"`
	Label         string  `json:"label"`
	Type          string  `json:"type"`
	BucketID      string  `json:"bucketId"`
	BucketName    string  `json:"bucketName"`
	ConfidenceTag string  `json:"confidenceTag"`
	Confidence    float64 `json:"confidence"`
	Score         float64 `json:"score"`
	Source        string  `json:"source"`
	Excerpt       string  `json:"excerpt"`
	CommunityID   string  `json:"communityId,omitempty"` // 커뮤니티 식별자 (지시 13, 선택)
}

// SearchMeta는 검색 메타데이터다.
type SearchMeta struct {
	StoresQueried     int   `json:"storesQueried"`
	TookMs            int64 `json:"tookMs"`
	ExcludedAmbiguous int   `json:"excludedAmbiguous"`
	// Transitioning은 진행 중 마이그레이션이 있으면 true (지시 32 D-26, 명세 338행).
	Transitioning bool `json:"transitioning"`
	// TransitionMigrationID는 진행 중 마이그레이션의 id다 (지시 284) —
	// 있으면 문자열, 없으면 null이 되게 포인터로 둔다. transitioning과 같은 판정에서 나온다.
	TransitionMigrationID *string `json:"transitionMigrationId"`
}

// Search는 통합 검색을 처리한다 (GET /search).
// 파사드 fan-out: 모든 활성 버킷 스토어를 병렬 조회 후 병합 (R-SEA-1).
func (h *Handler) Search(w http.ResponseWriter, r *http.Request) {
	start := time.Now()

	// 쿼리 파라미터 파싱 (API 명세 §4.3)
	q := r.URL.Query().Get("q")
	if q == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "q 파라미터가 필요합니다."
		problem.Write(w, p)
		return
	}

	confidence := r.URL.Query().Get("confidence")
	if confidence == "" {
		confidence = "exclude_ambiguous" // 기본: AMBIGUOUS 제외 (지시 18-5, R-SEA-4)
	}

	// 쪽 나누기 규칙을 맞춘다 (지시 101 D-87). 결정적 순서는 점수 내림차순·
	// 동점이면 gid 오름차순이고, 커서는 기존 형식을 쓴다 — 점수는 문자열로
	// 싣는다(왕복해도 값이 같으므로 동점 판정이 쪽 사이에서 흔들리지 않는다).
	page, err := pagination.Parse(r, searchCursorKeys)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	limit := page.Limit()

	// 활성 버킷 목록 조회
	buckets, err := h.bucketSvc.ListBuckets(r.Context())
	if err != nil {
		h.log.Error("버킷 목록 조회 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// fan-out: 각 버킷의 스토어를 병렬 조회 — 결과 노드와 제외 건수를 함께 수집
	type bucketResult struct {
		bucketID      string
		items         []graphstore.NodeResult
		excludedCount int64 // AMBIGUOUS 제외 건수 (지시 19-2)
		err           error
	}

	results := make(chan bucketResult, len(buckets))
	for _, bucket := range buckets {
		go func(b BucketInfo) {
			// 지시 102 D-88: 스토어마다 창을 적용한다 — 한 번에 읽는 최대
			// 건수는 storeWindow(기본 5000)다. 대상이 그보다 많으면 잘렸을
			// 수 있고, 이때 warn 로그를 남긴다. 응답 쪽 크기와는 별개다.
			items, err := h.queryStore(r.Context(), b.ID, "search_nodes", map[string]any{
				"q":          q,
				"confidence": confidence,
				"limit":      h.storeWindow,
			})
			if err != nil {
				results <- bucketResult{bucketID: b.ID, err: err}
				return
			}
			res := bucketResult{bucketID: b.ID, items: items}
			// 지시 102 D-88: 창이 가득 찼으면 잘렸을 수 있다 — warn 로그.
			if len(items) >= h.storeWindow {
				h.log.Warn("스토어 조회 창 초과 가능: 검색, 버킷 " + b.ID + ", 창 " + strconv.Itoa(h.storeWindow))
			}
			// 기본(AMBIGUOUS 제외) 조회일 때 제외 건수를 센다 (R-SEA-4)
			if confidence != "all" {
				cnt, err := h.stores.QueryCount(r.Context(), b.ID, "count_ambiguous", map[string]any{
					"q": q,
				})
				if err == nil {
					res.excludedCount = cnt
				}
			}
			results <- res
		}(bucket)
	}

	// 병합
	merged := []SearchItem{}
	storesQueried := 0
	excludedAmbiguous := 0

	// 점수 계산용 버킷 정보 맵 (R-SEA-2)
	bucketMap := make(map[string]string)
	bucketOrderMap := make(map[string]int)
	for i, b := range buckets {
		bucketMap[b.ID] = b.Name
		bucketOrderMap[b.ID] = i
	}

	for i := 0; i < len(buckets); i++ {
		res := <-results
		if res.err != nil {
			// 스토어 오류는 로그만 — 다른 버킷 결과는 반환 (부분 결과)
			h.log.Error("스토어 조회 실패", res.err)
			continue
		}
		storesQueried++
		excludedAmbiguous += int(res.excludedCount)
		for _, item := range res.items {
			// R-SEA-2: 신뢰도·최신성·버킷 우선순위 가중치
			// 최신성은 노드 저장값이 없어 중립(0.5) — 스토어 스키마 확장 후 정밀화
			score := searchscore.Compute(searchscore.Input{
				ConfidenceTag:   item.ConfidenceTag,
				Confidence:      item.Confidence,
				CreatedAt:       time.Time{}, // 중립
				BucketSortOrder: bucketOrderMap[res.bucketID],
				TotalBuckets:    len(buckets),
			}, time.Now())

			merged = append(merged, SearchItem{
				GID:           item.GID,
				Label:         item.Label,
				Type:          item.Type,
				BucketID:      res.bucketID,
				BucketName:    bucketMap[res.bucketID],
				ConfidenceTag: item.ConfidenceTag,
				Confidence:    item.Confidence,
				Score:         score,
				Source:        item.Source,
				Excerpt:       item.Excerpt,
			})
		}
	}

	// 점수 내림차순 정렬 (R-SEA-2 재정렬) — 지시 101 D-87: 동점이면 gid
	// 오름차순으로 세운다. 기존 상위 순위는 그대로다 (동점 기준만 덧붙임).
	sortSearchItems(merged)

	// 지시 101 D-87: 결정적 순서가 생겼으므로 커서로 쪽을 나눈다. 스토어
	// 조회에 상한이 없어(relate --max-rows 0) 전체를 받은 뒤 메모리에서 자른다.
	//
	// 점수는 문자열 비교가 아니라 숫자로 비교한다 — '0.595'는 '0.47'보다 크지만
	// 문자열 사전순으로는 작다. 그래서 검색 쪽 나누기는 pagination.After 대신
	// searchAfter를 쓴다 (점수 내림차순·동점이면 gid 오름차순).
	kept := make([]SearchItem, 0, len(merged))
	cur := cursorFromPage(page)
	for _, it := range merged {
		if !searchAfter(it.Score, it.GID, cur) {
			continue
		}
		kept = append(kept, it)
	}
	hasMore := len(kept) > limit
	if hasMore {
		kept = kept[:limit]
	}
	next := ""
	if hasMore && len(kept) > 0 {
		last := kept[len(kept)-1]
		next = pagination.CursorOf(searchCursorKeys,
			[]string{scoreKey(last.Score), last.GID}, []bool{false, false})
	}

	transitioning, transitionMigrationID := h.inTransitioning(r)
	response := SearchResponse{
		Items:      kept,
		NextCursor: strPtrOrNil(next),
		Meta: SearchMeta{
			StoresQueried:         storesQueried,
			TookMs:                time.Since(start).Milliseconds(),
			ExcludedAmbiguous:     excludedAmbiguous,
			Transitioning:         transitioning,
			TransitionMigrationID: transitionMigrationID,
		},
		HasMore: hasMore,
	}

	_ = json.NewEncoder(w).Encode(response)
}

// strPtrOrNil는 빈 문자열이면 nil 포인터를 돌려준다 (nextCursor는 문자열 또는 null).
func strPtrOrNil(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

// queryStore는 버킷 스토어를 조회한다.
// 잠김(ErrStoreBusy) 재시도는 graphstore가 담당한다 (한 곳에서 모든 읽기 경로가 같이 산다).
func (h *Handler) queryStore(ctx context.Context, bucketID, view string, params map[string]any) ([]graphstore.NodeResult, error) {
	return h.stores.Query(ctx, bucketID, view, params)
}

// pageFetchLimit은 조회 건수 한도를 정한다. 초과분을 한 건 더 읽어야
// "잘렸다"를 알 수 있으므로 정한 건수보다 1건 크게 읽는다.
func pageFetchLimit(limit int) int {
	if limit >= pagination.MaxLimit {
		return pagination.MaxLimit
	}
	return limit + 1
}

// 지시 101 D-87 — 스토어 조회 넷의 결정적 순서와 메모리 쪽 나누기.
//
// 순서: 검색은 점수 내림차순·동점이면 gid 오름차순, 이웃·역링크·나가는 링크는
// 라벨 오름차순·동점이면 gid 오름차순(라벨이 없는 행은 빈 문자열로 앞쪽에 선다).
// gid 는 유일해서 순서가 완전히 정해진다.
//
// 쪽 나누기는 internal/pagination 의 커서 형식을 그대로 쓴다 — 스토어 결과를
// 전부 받아 메모리에서 정렬하고 커서 뒤의 limit 개를 자른다(키셋). 커서 열
// 값은 정렬 순서대로 문자열 배열로 만들고 pagination.Page.After 로 판정한다.
// 점수는 실수라 커서에 최단 왕복 문자열('g' 형식)로 싣는다 — 파싱하면 원래
// 값과 같은 실수가 되므로 동점 판정이 쪽 사이에서 흔들리지 않는다.

// 검색 커서 열 — 점수(내림차순)·gid(오름차순). 두 개가 모두 필요해야 동점
// 행이 쪽 경계에서 빠지거나 겹치지 않는다. 열 이름은 메모리 비교용이다 —
// SQL 에 들어가지 않는다.
var searchCursorKeys = []pagination.Key{
	{Column: "score", Desc: true},
	{Column: "gid"},
}

// 그래프 목록 커서 열 — 라벨(오름차순)·gid(오름차순). 이웃·역링크·나가는
// 링크 셋이 같이 쓴다.
var graphListCursorKeys = []pagination.Key{
	{Column: "label"},
	{Column: "gid"},
}

// 그래프 탐색 커서 열 — gid 오름차순 (지시 245, 명세 §2.3). gid 는 유일해서
// 둘째 열이 필요 없다. 열 이름은 메모리 비교용이다 — SQL 에 들어가지 않는다.
var exploreCursorKeys = []pagination.Key{
	{Column: "gid"},
}

// scoreKey 는 점수를 커서에 싣는 문자열로 바꾼다.
//
// 'g' 형식은 최단 왕복 표현이다 — 파싱하면 원래 값과 같은 실수가 된다
// (단위 테스트로 확인). 점수는 0~1 클램프 값이라 지수 형태도 짧게 나온다.
func scoreKey(score float64) string {
	return strconv.FormatFloat(score, 'g', -1, 64)
}

// 검색 커서 한 쌍 — 점수와 gid. 페이지에서 커서가 있으면 그 값, 없으면 없음.
type searchCursorPair struct {
	has   bool
	score float64
	gid   string
}

// cursorFromPage 는 페이지의 커서 값을 점수 쌍으로 꺼낸다. 커서가 없으면
// has=false — 모든 행이 '뒤'이므로 첫 쪽이다.
func cursorFromPage(page pagination.Page) searchCursorPair {
	raw := page.CursorValues()
	if len(raw) != 2 {
		return searchCursorPair{}
	}
	score, err := strconv.ParseFloat(raw[0], 64)
	if err != nil {
		// 커서는 서버가 만든 값이다 — 해석 실패는 프로그래밍 오류다.
		// 페이지 생성이 이미 거렀으므로 여기서는 첫 쪽으로 둔다.
		return searchCursorPair{}
	}
	return searchCursorPair{has: true, score: score, gid: raw[1]}
}

// searchAfter 는 행(점수, gid)이 커서보다 정렬 순서에서 뒤에 있는지 판정한다
// (지시 101 D-87). 점수는 숫자로, gid는 문자열로 비교한다 — 커서가 없으면
// 모든 행이 참이다.
//
// 정렬이 점수 내림차순이라 커서 뒤의 행은 더 작은 점수를 갖는다(동점이면
// 더 큰 gid). 그래서 점수 비교는 작을 때 참이다.
//
// pagination.Page.After는 문자열 비교라 점수에 쓰면 안 된다 ('0.595'는
// '0.47'보다 크지만 사전순으로는 작다). 그래서 검색만 이 함수를 쓴다.
// 라벨·gid 목록(그래프 셋)은 문자열 비교가 맞으므로 페이지의 After를 쓴다.
func searchAfter(score float64, gid string, cur searchCursorPair) bool {
	if !cur.has {
		return true
	}
	if score != cur.score {
		return score < cur.score // 점수 내림차순 — 작은 점수가 뒤
	}
	return gid > cur.gid // 동점이면 gid 오름차순 — 큰 gid가 뒤
}

// sortSearchItems 는 검색 결과를 결정적 순서로 세운다 (점수 내림차순·gid 오름차순).
// 예전의 정렬(sort.SliceStable — 점수 내림차순) 뒤에 동점 기준만 더했다 —
// 기존 상위 순위는 바뀌지 않는다.
func sortSearchItems(items []SearchItem) {
	sort.SliceStable(items, func(i, j int) bool {
		if items[i].Score != items[j].Score {
			return items[i].Score > items[j].Score
		}
		return items[i].GID < items[j].GID
	})
}

// sortNodeResults 는 이웃·역링크·나가는 링크 결과를 결정적 순서로 세운다
// (라벨 오름차순·동점이면 gid 오름차순).
func sortNodeResults(items []graphstore.NodeResult) {
	sort.SliceStable(items, func(i, j int) bool {
		if items[i].Label != items[j].Label {
			return items[i].Label < items[j].Label
		}
		return items[i].GID < items[j].GID
	})
}

// 조회 오류를 로그에 남기고 503으로 끝낸다.
// 지시 56 W1: 스토어 파일이 없는 것은 조회 실패가 아니라 그래프가 빈 상태다 —
// 인제스트를 한 번도 하지 않은 새 버킷은 스토어 파일이 없으므로
// 빈 결과로 내려야 한다 (명세: 없는 노드 404, 없는 그래프는 빈 결과).
// 경로는 응답에 싣지 않는다 (지시 56 W2).
func (h *Handler) storeReadFailed(w http.ResponseWriter, what string, err error) bool {
	if errors.Is(err, graphstore.ErrStoreNotFound) {
		h.log.Warn(what + " — 스토어 파일 없음(빈 그래프)")
		return false
	}
	h.log.Error(what, err)
	problem.Write(w, problem.New(problem.CodeStoreUnavailable, http.StatusServiceUnavailable))
	return true
}

// inTransitioning은 진행 중 마이그레이션이 있는지와 그 id를 반환한다 (지시 32 D-26·284).
// id가 있으면 transitioning은 true, 없으면 false — 두 값은 한 판정에서 나온다.
func (h *Handler) inTransitioning(r *http.Request) (bool, *string) {
	if h.migStatus == nil {
		return false, nil
	}
	if id, ok := h.migStatus.InProgressID(r.Context()); ok {
		return true, &id
	}
	return false, nil
}

// Suggest는 검색 자동완성을 반환한다 (GET /search/suggest).
// 검색 파사드를 재사용하되 결과 수를 제한해 라벨 목록만 반환.
func (h *Handler) Suggest(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"suggestions": []string{},
		})
		return
	}

	// 자동완성은 소수 결과 — 상위 10개
	buckets, err := h.bucketSvc.ListBuckets(r.Context())
	if err != nil {
		h.log.Error("버킷 목록 조회 실패 (제안)", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	suggestions := []string{}
	seen := map[string]bool{}
	for _, bucket := range buckets {
		results, err := h.stores.Query(r.Context(), bucket.ID, "search_nodes", map[string]any{
			"q":          q,
			"confidence": "all",
			"limit":      10,
		})
		if err != nil {
			continue // 부분 결과 정책
		}
		for _, item := range results {
			if seen[item.Label] {
				continue
			}
			seen[item.Label] = true
			suggestions = append(suggestions, item.Label)
			if len(suggestions) >= 10 {
				break
			}
		}
		if len(suggestions) >= 10 {
			break
		}
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"suggestions": suggestions,
	})
}

// ── 노드 조회 (API 명세 §4.4) ─────────────────────────────────────────────

// NodeResponse는 노드 상세 응답이다.
type NodeResponse struct {
	GID           string  `json:"gid"`
	Label         string  `json:"label"`
	Type          string  `json:"type"`
	BucketID      string  `json:"bucketId"`
	ConfidenceTag string  `json:"confidenceTag"`
	Confidence    float64 `json:"confidence"`
	Source        string  `json:"source"`
	Excerpt       string  `json:"excerpt"`
	// CreatedAt은 노드가 적재된 시각 (지시 217 — 요구사항 239행 created_at 속성).
	// 스토어에 든 글자 그대로(ISO 시각). 없는 옛 노드는 null — 키는 항상 싣는다.
	CreatedAt *string `json:"createdAt"`
}

// ExploreEdge는 그래프 탐색 응답의 간선이다 — 이번 쪽에 돌려준 노드들 사이의
// 간선 (지시 17-A: 간선 뷰 포함).
type ExploreEdge struct {
	GID       string `json:"gid"`
	SourceGID string `json:"sourceGid"`
	TargetGID string `json:"targetGid"`
	Type      string `json:"type"`
}

// Explore는 그래프 탐색 데이터를 반환한다 (GET /graph/explore — 화면 08·24).
// 버킷 목록의 노드와 간선을 모아 반환 (지시 17-A: 간선 뷰 포함).
// 쪽 나누기는 명세 §2.3 커서 규칙 (지시 245) — 순서는 gid 오름차순이고,
// 같은 조건의 전체 노드 수는 meta.totalNodes, 노드의 source 는 스토어 속성 그대로다.
func (h *Handler) Explore(w http.ResponseWriter, r *http.Request) {
	// limit — 정수가 아니거나 1 미만이면 400, 200을 넘으면 200 (명세 §2.3, 기존 도우미).
	// 기본값은 이 엔드포인트의 기존 값 200 유지 — 기존 호출자는 그대로 동작한다 (지시 245).
	limit, err := pagination.ParseLimit(r)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if r.URL.Query().Get("limit") == "" {
		limit = 200
	}

	// cursor — 기존 커서 도우미의 형식을 그대로 쓴다 (지시 245). 해석하지 못하면 400.
	page, err := pagination.ParseCursorWithLimit(r.URL.Query().Get("cursor"), limit, exploreCursorKeys)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	confidence := r.URL.Query().Get("confidence")
	if confidence == "" {
		confidence = "all"
	}

	// 버킷 목록 — 전체 또는 지정
	buckets, err := h.bucketSvc.ListBuckets(r.Context())
	if err != nil {
		h.log.Error("버킷 목록 조회 실패 (그래프 탐색)", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	if b := r.URL.Query().Get("buckets"); b != "" {
		want := map[string]bool{}
		for _, id := range strings.Split(b, ",") {
			want[strings.TrimSpace(id)] = true
		}
		filtered := buckets[:0]
		for _, bk := range buckets {
			if want[bk.ID] {
				filtered = append(filtered, bk)
			}
		}
		buckets = filtered
	}

	// 노드 수집 — 스토어마다 창만큼 읽고 병합한다 (지시 102 D-88 창, 검색 fan-out 과 동일).
	// 쪽 자르기는 병합·정렬 뒤에 한다 — gid 는 버킷을 넘나드는 전역 순서라서
	// 버킷별로 자르면 쪽 경계가 어긋난다.
	fetched := []SearchItem{}
	storesQueried := 0
	totalNodes := int64(0)
	truncated := false
	for _, bk := range buckets {
		results, err := h.stores.Query(r.Context(), bk.ID, "all_nodes", map[string]any{
			"confidence": confidence,
			"offset":     0,
			"limit":      h.storeWindow,
		})
		if err != nil {
			// 스토어 오류는 로그만 — 부분 결과 반환 (검색과 동일 정책)
			h.log.Error("그래프 탐색 스토어 조회 실패", err)
			continue
		}
		storesQueried++
		// 지시 102 D-88: 창이 가득 찼으면 잘렸을 수 있다 — warn 로그.
		if len(results) >= h.storeWindow {
			h.log.Warn("스토어 조회 창 초과 가능: 그래프 탐색, 버킷 " + bk.ID + ", 창 " + strconv.Itoa(h.storeWindow))
			// 지시 283 — 잘렸을 수 있음을 응답으로 알린다 (화면이 알 방법은 응답뿐).
			truncated = true
		}
		// 전체 노드 수 — 노드 목록과 같은 조건 (지시 245). 오류는 로그만 (부분 결과 정책과 동일).
		if cnt, err := h.stores.QueryCount(r.Context(), bk.ID, "all_nodes_count", map[string]any{
			"confidence": confidence,
		}); err == nil {
			totalNodes += cnt
		}
		for _, item := range results {
			fetched = append(fetched, SearchItem{
				GID:           item.GID,
				Label:         item.Label,
				Type:          item.Type,
				BucketID:      bk.ID,
				BucketName:    bk.Name,
				ConfidenceTag: item.ConfidenceTag,
				Confidence:    item.Confidence,
				// 지시 245 — 노드 상세(GET /nodes/{gid})와 같은 속성 (n.source).
				// 노드에 그 속성이 없으면 빈 글자 그대로다.
				Source: item.Source,
			})
		}
	}

	// 결정적 순서 — gid 오름차순 (유일키, 명세 §2.3).
	sort.Slice(fetched, func(i, j int) bool { return fetched[i].GID < fetched[j].GID })

	// 한 쪽 자르기 — 이번 쪽 노드, 다음 쪽 커서, 더 있음 여부.
	nodes, next, hasMore := pageExploreItems(fetched, page)

	// 간선 수집 — 응답에 포함 (지시 17-A)
	// 노드 집합 내의 양 끝점을 가진 간선만 반환 (이번 쪽에 없는 노드로 향하는 간선 제외)
	nodeGIDSet := make(map[string]bool)
	for _, n := range nodes {
		nodeGIDSet[n.GID] = true
	}
	exploreEdges := []ExploreEdge{}
	edgeSeen := make(map[string]bool) // 중복 간선 제거용
	for _, bk := range buckets {
		for _, n := range nodes {
			if n.BucketID != bk.ID {
				continue
			}
			neighbors, err := h.stores.Query(r.Context(), bk.ID, "neighbors", map[string]any{
				"gid":   n.GID,
				"limit": 50,
			})
			if err == nil {
				for _, neighbor := range neighbors {
					// 노드 집합 내의 간선만 포함
					if !nodeGIDSet[neighbor.GID] {
						continue
					}
					// 간선 키 (정규화: 작은 gid가 앞)
					src, dst := n.GID, neighbor.GID
					if src > dst {
						src, dst = dst, src
					}
					edgeKey := src + "|" + dst
					if edgeSeen[edgeKey] {
						continue
					}
					edgeSeen[edgeKey] = true
					edgeType := neighbor.EdgeType
					if edgeType == "" {
						edgeType = "RELATED"
					}
					exploreEdges = append(exploreEdges, ExploreEdge{
						GID:       "e-" + edgeKey,
						SourceGID: src,
						TargetGID: dst,
						Type:      edgeType,
					})
				}
			}
		}
	}

	// 커뮤니티 클러스터링 — 노드에 커뮤니티 식별자 실기 (지시 13)
	if len(nodes) > 0 && len(nodes) <= community.MaxNodes {
		nodeGIDs := make([]string, len(nodes))
		communityEdges := []community.Edge{}
		for i, n := range nodes {
			nodeGIDs[i] = n.GID
		}
		for _, e := range exploreEdges {
			communityEdges = append(communityEdges, community.Edge{Src: e.SourceGID, Dst: e.TargetGID})
		}
		if cluster, err := community.Louvain(nodeGIDs, communityEdges); err == nil {
			for i := range nodes {
				if comm, ok := cluster[nodes[i].GID]; ok {
					nodes[i].CommunityID = fmt.Sprintf("c%d", comm)
				}
			}
		}
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"nodes":      nodes,
		"edges":      exploreEdges,
		"nextCursor": pagination.NilIfEmpty(next),
		"hasMore":    hasMore,
		"meta": map[string]any{
			"storesQueried": storesQueried,
			"nodeCount":     len(nodes),
			"edgeCount":     len(exploreEdges),
			// 지시 245 — 같은 조건(buckets·confidence·외부 참조 제외)의 전체 노드 수.
			"totalNodes": totalNodes,
			// 지시 283 — 조회한 스토어 중 하나라도 창에 닿았으면 true (뒤쪽 노드 유실 가능성).
			"truncated": truncated,
		},
	})
}

// pageExploreItems 는 정렬된 그래프 탐색 결과를 한 쪽으로 자른다 (지시 245).
// 입력은 gid 오름차순으로 정렬돼 있어야 한다. 자른 쪽의 마지막 행으로 다음
// 커서를 만들고, 더 없으면 빈 문자열을 돌려준다 — 이웃 쪽 나누기
// (pageNodeResults) 와 같은 방식이다.
func pageExploreItems(items []SearchItem, page pagination.Page) (cut []SearchItem, next string, hasMore bool) {
	kept := make([]SearchItem, 0, len(items))
	for _, it := range items {
		if !page.After([]string{it.GID}) {
			continue
		}
		kept = append(kept, it)
	}
	hasMore = page.HasMore(len(kept))
	if len(kept) > page.Limit() {
		kept = kept[:page.Limit()]
	}
	if hasMore && len(kept) > 0 {
		last := kept[len(kept)-1]
		next = pagination.CursorOf(exploreCursorKeys, []string{last.GID}, []bool{false})
	}
	return kept, next, hasMore
}

// GetNode는 노드 상세를 반환한다 (GET /graph/nodes/{gid}).
func (h *Handler) GetNode(w http.ResponseWriter, r *http.Request) {
	gid := pathparam.Get(r, "gid")
	if gid == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "gid가 필요합니다."
		problem.Write(w, p)
		return
	}

	// gid에서 버킷 ID 추출 (형식: ws{N}:{bucket}:{id})
	bucketID := extractBucketFromGID(gid)
	if bucketID == "" {
		p := problem.New(problem.CodeInvalidGID, http.StatusBadRequest)
		p.Detail = "잘못된 gid 형식입니다."
		problem.Write(w, p)
		return
	}

	results, err := h.stores.Query(r.Context(), bucketID, "node_detail", map[string]any{
		"gid": gid,
	})
	if err != nil {
		if h.storeReadFailed(w, "노드 조회 실패", err) {
			return
		}
		results = nil // 지시 56 W1: 스토어 파일 없음 — 빈 그래프 (아래에서 404)
	}

	if len(results) == 0 {
		p := problem.New(problem.CodeNodeNotFound, http.StatusNotFound)
		p.Detail = "노드를 찾을 수 없습니다."
		problem.Write(w, p)
		return
	}

	item := results[0]
	// 지시 217 — createdAt 은 스토어에 든 글자 그대로 실는다. 없는 옛 노드는
	// 빈 문자열로 오므로 null 로 바꾼다 (키는 항상 싣는다).
	var createdAt *string
	if item.CreatedAt != "" {
		createdAt = &item.CreatedAt
	}
	_ = json.NewEncoder(w).Encode(NodeResponse{
		GID:           item.GID,
		Label:         item.Label,
		Type:          item.Type,
		BucketID:      item.BucketID,
		ConfidenceTag: item.ConfidenceTag,
		Confidence:    item.Confidence,
		Source:        item.Source,
		Excerpt:       item.Excerpt,
		CreatedAt:     createdAt,
	})
}

// GetContext는 노드의 원문 맥락을 반환한다 (GET /nodes/{gid}/context — 화면 22).
// 지시 44 D-37: 원본 확장 컨텍스트 — 마크다운 원본에서 발췌 앞뒤 문맥을 보여준다.
func (h *Handler) GetContext(w http.ResponseWriter, r *http.Request) {
	gid := pathparam.Get(r, "gid")
	if gid == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "gid가 필요합니다."
		problem.Write(w, p)
		return
	}

	bucketID := extractBucketFromGID(gid)
	if bucketID == "" {
		problem.Write(w, problem.New(problem.CodeInvalidGID, http.StatusBadRequest))
		return
	}

	results, err := h.stores.Query(r.Context(), bucketID, "node_detail", map[string]any{
		"gid": gid,
	})
	if err != nil {
		if h.storeReadFailed(w, "노드 컨텍스트 조회 실패", err) {
			return
		}
		results = nil // 지시 56 W1: 스토어 파일 없음 — 빈 그래프 (아래에서 404)
	}

	if len(results) == 0 {
		p := problem.New(problem.CodeNodeNotFound, http.StatusNotFound)
		p.Detail = "노드를 찾을 수 없습니다."
		problem.Write(w, p)
		return
	}

	item := results[0]

	// 지시 44 D-37: 원본 파일 읽기 및 발췌 컨텍스트 찾기
	contextAvailable := false
	reason := ""
	before := ""
	after := ""
	truncatedBefore := false
	truncatedAfter := false

	if h.sourceReader != nil && item.Source != "" && item.Excerpt != "" {
		// 원본 파일 찾기
		sourcePath, err := h.sourceReader.FindSourceFile(item.Source)
		if err == nil {
			// 원본 파일 읽기
			data, err := h.sourceReader.ReadSourceFile(sourcePath)
			if err == nil {
				// 발췌 위치 찾기 및 컨텍스트 추출
				b, a, tb, ta, err := h.sourceReader.FindExcerptContext(data, item.Excerpt)
				if err == nil {
					before = b
					after = a
					truncatedBefore = tb
					truncatedAfter = ta
					contextAvailable = true
				} else {
					reason = sourcefile.FormatError(err)
				}
			} else {
				reason = sourcefile.FormatError(err)
			}
		} else {
			reason = sourcefile.FormatError(err)
		}
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"gid":              item.GID,
		"source":           item.Source,
		"excerpt":          item.Excerpt,
		"before":           before,
		"after":            after,
		"contextAvailable": contextAvailable,
		"reason":           reason,
		"truncatedBefore":  truncatedBefore,
		"truncatedAfter":   truncatedAfter,
	})
}

// GetNeighbors는 인접 노드를 반환한다 (GET /graph/neighbors).
func (h *Handler) GetNeighbors(w http.ResponseWriter, r *http.Request) {
	gid := r.URL.Query().Get("gid")
	if gid == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "gid 파라미터가 필요합니다."
		problem.Write(w, p)
		return
	}

	bucketID := extractBucketFromGID(gid)
	if bucketID == "" {
		p := problem.New(problem.CodeInvalidGID, http.StatusBadRequest)
		problem.Write(w, p)
		return
	}

	// 쪽 나누기 (지시 101 D-87). 결정적 순서는 라벨 오름차순·동점이면 gid
	// 오름차순이다. 지시 102 D-88: 스토어마다 창(storeWindow, 기본 5000)을
	// 적용한 뒤 메모리에서 정렬·자른다.
	page, err := pagination.Parse(r, graphListCursorKeys)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	results, err := h.stores.Query(r.Context(), bucketID, "neighbors", map[string]any{
		"gid":   gid,
		"limit": h.storeWindow,
	})
	if err != nil {
		if h.storeReadFailed(w, "인접 노드 조회 실패", err) {
			return
		}
		results = nil // 지시 56 W1: 스토어 파일 없음 — 이웃 0건
	}
	// 지시 102 D-88: 창이 가득 찼으면 잘렸을 수 있다 — warn 로그.
	if len(results) >= h.storeWindow {
		h.log.Warn("스토어 조회 창 초과 가능: 이웃, 버킷 " + bucketID + ", 창 " + strconv.Itoa(h.storeWindow))
	}

	// 지시 38 F2: 이웃도 같은 규칙으로 1단계만 크로스 버킷이다.
	// 이웃이 다른 버킷의 노드(소스 스토어에서는 라벨 없는 외부 참조)면
	// 대상 버킷 스토어에서 라벨·유형을 읽어 채운다 — 빈 노드로 노출하지 않는다.
	// 한계: 1단계만 확장한다. 이웃의 이웃(깊이 2)은 같은 버킷 안에서만 조회된다.
	for i := range results {
		item := &results[i]
		if item.Label != "" {
			continue // 같은 버킷 이웃은 이미 채워짐
		}
		dstBucket := extractBucketFromGID(item.GID)
		if dstBucket == "" || dstBucket == bucketID {
			continue
		}
		dstResults, err := h.stores.Query(r.Context(), dstBucket, "node_detail", map[string]any{"gid": item.GID})
		if err != nil || len(dstResults) == 0 {
			// 대상 버킷 아카이브·삭제 — 빈 라벨로 남긴다 (이웃 조회는 dangling을 표현하지 않는다).
			continue
		}
		item.Label = dstResults[0].Label
		item.Type = dstResults[0].Type
		item.ConfidenceTag = dstResults[0].ConfidenceTag
		item.Confidence = dstResults[0].Confidence
	}

	sortNodeResults(results)
	cut, next, more := pageNodeResults(results, page)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"items":      cut,
		"count":      len(cut),
		"nextCursor": pagination.NilIfEmpty(next),
		"hasMore":    more,
	})
}

// pageNodeResults 는 정렬된 이웃·역링크·나가는 링크 결과를 한 쪽으로 자른다
// (지시 101 D-87). 입력은 정렬돼 있어야 한다 — 호출자가 sortNodeResults 를
// 먼저 부른다. 자른 쪽의 마지막 행으로 다음 커서를 만들고, 더 없으면 빈
// 문자열을 돌려준다.
func pageNodeResults(items []graphstore.NodeResult, page pagination.Page) (cut []graphstore.NodeResult, next string, hasMore bool) {
	kept := make([]graphstore.NodeResult, 0, len(items))
	for _, it := range items {
		if !page.After([]string{it.Label, it.GID}) {
			continue
		}
		kept = append(kept, it)
	}
	hasMore = page.HasMore(len(kept))
	if len(kept) > page.Limit() {
		kept = kept[:page.Limit()]
	}
	if hasMore && len(kept) > 0 {
		last := kept[len(kept)-1]
		next = pagination.CursorOf(graphListCursorKeys,
			[]string{last.Label, last.GID}, []bool{false, false})
	}
	return kept, next, hasMore
}

// GetLinks는 나가는 링크를 반환한다 (GET /nodes/{gid}/links).
// 지시 37 D-27: 대상이 외부 참조(다른 버킷)면 대상 버킷 스토어에서 라벨·유형·신뢰도를 읽어 채운다.
// 대상 버킷이 아카이브·삭제됐으면 dangling: true로 돌려주고 오류로 만들지 않는다.
func (h *Handler) GetLinks(w http.ResponseWriter, r *http.Request) {
	gid := pathparam.Get(r, "gid")
	if gid == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "gid가 필요합니다."
		problem.Write(w, p)
		return
	}

	bucketID := extractBucketFromGID(gid)
	if bucketID == "" {
		problem.Write(w, problem.New(problem.CodeInvalidGID, http.StatusBadRequest))
		return
	}

	// 쪽 나누기 (지시 101 D-87). 결정적 순서는 라벨 오름차순·동점이면 gid
	// 오름차순이다. 지시 102 D-88: 스토어마다 창(storeWindow, 기본 5000)을
	// 적용한 뒤 메모리에서 정렬·자른다.
	page, err := pagination.Parse(r, graphListCursorKeys)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	results, err := h.stores.Query(r.Context(), bucketID, "links", map[string]any{
		"gid":   gid,
		"limit": h.storeWindow,
	})
	if err != nil {
		if h.storeReadFailed(w, "나가는 링크 조회 실패", err) {
			return
		}
		results = nil // 지시 56 W1: 스토어 파일 없음 — 링크 0건
	}
	// 지시 102 D-88: 창이 가득 찼으면 잘렸을 수 있다 — warn 로그.
	if len(results) >= h.storeWindow {
		h.log.Warn("스토어 조회 창 초과 가능: 링크, 버킷 " + bucketID + ", 창 " + strconv.Itoa(h.storeWindow))
	}

	// 지시 37 D-27: 크로스 버킷 대상 보강 — 라벨이 비어 있으면 대상 버킷 스토어에서 읽어 채운다.
	for i := range results {
		item := &results[i]
		if item.Label != "" {
			continue // 같은 버킷 대상은 이미 채워짐
		}
		dstBucket := extractBucketFromGID(item.GID)
		if dstBucket == "" || dstBucket == bucketID {
			continue
		}
		dstResults, err := h.stores.Query(r.Context(), dstBucket, "node_detail", map[string]any{"gid": item.GID})
		if err != nil || len(dstResults) == 0 {
			// 대상 버킷 아카이브·삭제 — dangling 표시 (오류 아님).
			item.Label = ""
			item.Dangling = true
			continue
		}
		item.Label = dstResults[0].Label
		item.Type = dstResults[0].Type
		item.ConfidenceTag = dstResults[0].ConfidenceTag
		item.Confidence = dstResults[0].Confidence
	}

	sortNodeResults(results)
	cut, next, more := pageNodeResults(results, page)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"items":      cut,
		"count":      len(cut),
		"nextCursor": pagination.NilIfEmpty(next),
		"hasMore":    more,
	})
}

// GetBacklinks는 역링크를 반환한다 (GET /nodes/{gid}/backlinks — 화면 27).
// 지시 37 D-27: 대상 gid의 버킷 스토어 + 아카이브되지 않은 다른 모든 버킷 스토어에서
// '그 gid를 가리키는 간선'을 모은다. 버킷 수만큼 조회하므로 병렬로 하되 동시 4개 제한,
// 스토어 하나가 실패해도 나머지는 돌려주고 meta에 failedStores 수를 싣는다.
func (h *Handler) GetBacklinks(w http.ResponseWriter, r *http.Request) {
	gid := pathparam.Get(r, "gid")
	if gid == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "gid가 필요합니다."
		problem.Write(w, p)
		return
	}

	bucketID := extractBucketFromGID(gid)
	if bucketID == "" {
		problem.Write(w, problem.New(problem.CodeInvalidGID, http.StatusBadRequest))
		return
	}

	// 쪽 나누기 (지시 101 D-87). 결정적 순서는 라벨 오름차순·동점이면 gid
	// 오름차순이다. 지시 102 D-88: 여러 스토어의 결과를 합친 뒤에도 같은
	// 순서가 나와야 하므로 스토어마다 창(storeWindow, 기본 5000)을 적용한
	// 뒤 합쳐 정렬한다.
	page, err := pagination.Parse(r, graphListCursorKeys)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 조회 대상 버킷 목록 — 대상 gid의 버킷 + 활성 버킷 전체 (지시 37 D-27).
	buckets, err := h.bucketSvc.ListBuckets(r.Context())
	if err != nil {
		h.log.Error("버킷 목록 조회 실패 (백링크)", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	targetBuckets := []string{bucketID}
	seen := map[string]bool{bucketID: true}
	for _, b := range buckets {
		if !seen[b.ID] {
			targetBuckets = append(targetBuckets, b.ID)
			seen[b.ID] = true
		}
	}

	// 병렬 조회 — 동시 4개 제한 (지시 37 D-27).
	type storeResult struct {
		items []graphstore.NodeResult
		err   error
	}
	results := make([]storeResult, len(targetBuckets))
	sem := make(chan struct{}, 4)
	var wg sync.WaitGroup
	for i, b := range targetBuckets {
		wg.Add(1)
		go func(idx int, bucket string) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			items, err := h.stores.Query(r.Context(), bucket, "backlinks", map[string]any{
				"gid":   gid,
				"limit": h.storeWindow,
			})
			results[idx] = storeResult{items: items, err: err}
			// 지시 102 D-88: 창이 가득 찼으면 잘렸을 수 있다 — warn 로그.
			if err == nil && len(items) >= h.storeWindow {
				h.log.Warn("스토어 조회 창 초과 가능: 역링크, 버킷 " + bucket + ", 창 " + strconv.Itoa(h.storeWindow))
			}
		}(i, b)
	}
	wg.Wait()

	// 결과 병합 — 실패한 스토어는 건너뛰고 failedStores 수를 센다.
	var merged []graphstore.NodeResult
	failedStores := 0
	for _, res := range results {
		if res.err != nil {
			failedStores++
			h.log.Error("백링크 스토어 조회 실패", res.err)
			continue
		}
		merged = append(merged, res.items...)
	}

	// 지시 101 D-87: 합친 결과도 결정적 순서로 세운 뒤 쪽을 자른다.
	sortNodeResults(merged)
	cut, next, more := pageNodeResults(merged, page)

	_ = json.NewEncoder(w).Encode(map[string]any{
		"items":      cut,
		"count":      len(cut),
		"nextCursor": pagination.NilIfEmpty(next),
		"hasMore":    more,
		"meta": map[string]any{
			"storesQueried": len(targetBuckets),
			"failedStores":  failedStores,
			"note":          "크로스 버킷 백링크 — 활성 버킷 스토어를 모두 조회",
		},
	})
}

// ── 내부 헬퍼 ─────────────────────────────────────────────────────────────

// extractBucketFromGID는 gid에서 버킷 ID를 추출한다.
// gid 형식: ws{N}:{bucket-slug}:{node-id} (R-ID-1)
// 반환: 버킷 식별자 (스토어 파일명과 매핑 필요)
func extractBucketFromGID(gid string) string {
	parts := strings.SplitN(gid, ":", 3)
	if len(parts) != 3 {
		return ""
	}
	// 버킷 슬러그를 스토어 ID로 변환 — 실제 구현은 버킷 서비스 매핑 필요
	// 초기 구현: 슬러그를 그대로 반환 (버킷 목록에서 매칭)
	return parts[1]
}

// ── 커뮤니티 · 조건 검색 (§4.3·4.4 보강) ────────────────────────────────

// Communities는 커뮤니티(서브시스템) 목록을 반환한다 (GET /graph/communities — R-VIS-2).
// Louvain 모듈러리티 클러스터링으로 커뮤니티를 나눈다 (지시 13·14). 노드 상한 초과 시 유형 분포 대체.
func (h *Handler) Communities(w http.ResponseWriter, r *http.Request) {
	// 요청을 먼저 검증한다 — 계산은 비싸므로 잘못 된 요청에는 계산하지 않고
	// 400(problem)으로 끝낸다 (지시 97 D-83 (가)). 응답 본문을 쓰기 전에 끝나야
	// 하기 때문에 조립 함수에서는 400을 만들 수 없다.
	if _, err := pagination.ParseLimit(r); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if c := r.URL.Query().Get("cursor"); c != "" {
		if _, err := pagination.ParseCursorWithLimit(c, pagination.DefaultLimit, communityKeys); err != nil {
			problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
			return
		}
	}

	buckets, err := h.bucketSvc.ListBuckets(r.Context())
	if err != nil {
		h.log.Error("버킷 목록 조회 실패 (커뮤니티)", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 버킷 필터 (기존 동작 유지)
	if b := r.URL.Query().Get("buckets"); b != "" {
		want := map[string]bool{}
		for _, id := range strings.Split(b, ",") {
			want[strings.TrimSpace(id)] = true
		}
		filtered := buckets[:0]
		for _, bk := range buckets {
			if want[bk.ID] {
				filtered = append(filtered, bk)
			}
		}
		buckets = filtered
	}

	// 노드와 간선 수집 (간선은 neighbors 뷰로 추정)
	type nodeInfo struct {
		GID      string
		Label    string
		Type     string
		BucketID string
	}
	nodes := []nodeInfo{}
	edges := []community.Edge{}
	nodeGIDs := []string{}

	for _, bk := range buckets {
		results, err := h.stores.Query(r.Context(), bk.ID, "all_nodes", map[string]any{
			"confidence": "all",
			"offset":     0,
			"limit":      200,
		})
		if err != nil {
			h.log.Error("커뮤니티 집계 스토어 조회 실패", err)
			continue
		}
		for _, item := range results {
			nodes = append(nodes, nodeInfo{
				GID:      item.GID,
				Label:    item.Label,
				Type:     item.Type,
				BucketID: bk.ID,
			})
			nodeGIDs = append(nodeGIDs, item.GID)

			// 간선 수집: 각 노드의 이웃을 neighbors 뷰로 조회
			neighbors, err := h.stores.Query(r.Context(), bk.ID, "neighbors", map[string]any{
				"gid":   item.GID,
				"limit": 50,
			})
			if err == nil {
				for _, neighbor := range neighbors {
					// 중복 제거는 community.Louvain에서 수행
					edges = append(edges, community.Edge{Src: item.GID, Dst: neighbor.GID})
				}
			}
		}
	}

	// Louvain 클러스터링 실행
	cluster, err := community.Louvain(nodeGIDs, edges)
	if err != nil {
		if err == community.ErrTooManyNodes {
			// 노드 수 초과 — 기존 유형 분포 방식으로 대체
			h.log.Warn("커뮤니티 클러스터링 노드 수 초과 — 유형 분포로 대체")
			h.fallbackCommunities(w, r, buckets)
			return
		}
		h.log.Error("커뮤니티 클러스터링 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	// 커뮤니티별 통계 계산
	commNodes := make(map[int][]nodeInfo)
	for _, node := range nodes {
		comm := cluster[node.GID]
		commNodes[comm] = append(commNodes[comm], node)
	}

	// 간선별 커뮤니티 카운트는 라벨 규칙을 식별자 비교로 바꾼 뒤 쓰지 않는다 —
	// 예전 코드는 같은 커뮤니티의 모든 노드에 전체 간선 수를 같은 값으로 넣고
	// 있었다(항등 비교라 첫 동률 규칙이 아니라 모인 순서가 이겼다). 계측 값이
	// 어디에도 나가지 않으므로 계산을 멈춘다.

	// 커뮤니티 정보 생성
	items := []communityListItem{}

	// 커뮤니티 번호 순회 (1부터)
	for commNum := 1; commNum <= len(commNodes); commNum++ {
		commNodeList := commNodes[commNum]
		if len(commNodeList) == 0 {
			continue
		}

		// 라벨: 연결 수가 가장 많은 노드 (동률이면 gid 사전순).
		// 예전 코드는 라벨 변수와 식별자 변수를 한 데 써서 첫 행이 자기 자신을
		// 비교했다 — 식별자는 빈 문자열로 시작하므로 첫 비교가 항상 이겨
		// 결과적으로 "가장 먼저 모인 노드"를 고르며 결정적이었다. 같은 결과를
		// 식별자 비교로 나타낸다 (지시 97 D-83 (가) — 결정적인 순서를 명시).
		labelNode := commNodeList[0].Label
		labelGID := commNodeList[0].GID
		for _, node := range commNodeList[1:] {
			if node.GID < labelGID {
				labelGID = node.GID
				labelNode = node.Label
			}
		}

		items = append(items, communityListItem{
			ID:    fmt.Sprintf("c%d", commNum),
			Label: labelNode,
			Color: communityColor(commNum),
			Size:  len(commNodeList),
		})
	}

	_ = json.NewEncoder(w).Encode(communityListPayload(r, items, false))
}

// fallbackCommunities는 노드 수 초과 시 기존 유형 분포 방식으로 대체한다.
func (h *Handler) fallbackCommunities(w http.ResponseWriter, r *http.Request, buckets []BucketInfo) {
	typeCounts := map[string]int{}
	for _, bk := range buckets {
		results, err := h.stores.Query(context.Background(), bk.ID, "all_nodes", map[string]any{
			"confidence": "all",
			"offset":     0,
			"limit":      200,
		})
		if err != nil {
			h.log.Error("폴백 커뮤니티 집계 스토어 조회 실패", err)
			continue
		}
		for _, item := range results {
			typeCounts[item.Type]++
		}
	}

	// 맵을 그대로 반복하면 실행마다 순서가 달라지고, 커뮤니티 식별자(c1, c2…)가
	// 그 순서에 따라 정해지므로 같은 입력에서 다른 결과가 나온다. 쪽 나누기의
	// 커서도 이 식별자를 쓰기 때문에 순서를 유형 이름 오름차순으로 고정한다
	// (지시 97 D-83 (가)가 허용한 수정). 식별자는 1부터 이어 붙이는 규칙을
	// 유지하므로 첫 항목이 어떤 유형인지만 달라진다.
	items := communityFallbackItems(typeCounts)

	_ = json.NewEncoder(w).Encode(communityListPayload(r, items, true))
}

// communityFallbackItems는 유형 분수로 커뮤니티 목록을 만든다.
// 순서는 유형 이름 오름차순이다 — 결정적인 순서의 기준 (지시 97 D-83 (가)).
func communityFallbackItems(typeCounts map[string]int) []communityListItem {
	names := make([]string, 0, len(typeCounts))
	for t := range typeCounts {
		names = append(names, t)
	}
	sort.Strings(names)

	items := []communityListItem{}
	for _, t := range names {
		items = append(items, communityListItem{
			ID:    fmt.Sprintf("c%d", len(items)+1),
			Label: t,
			Color: communityColor(len(items) + 1),
			Size:  typeCounts[t],
		})
	}
	return items
}

// communityListItem은 커뮤니티 목록 한 행이다. 두 경로(클러스터링, 폴백)가
// 같은 응답을 내야 해서 패키지 수준에 둔다.
type communityListItem struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Color string `json:"color"`
	Size  int    `json:"size"`
}

// communityKeys는 커뮤니티 목록의 커서 열이다. 계산 결과라 식별자만 쓴다.
var communityKeys = []pagination.Key{{Column: "id"}}

// communityListPayload는 커뮤니티 목록 응답을 조립한다. 기존 키(items, count,
// meta)를 그대로 두고 nextCursor·hasMore을 덧붙인다 (지시 97 D-83 (가)).
//
// 목록이 계산 결과라 메모리에서 자른다 — 매 쪽마다 노드·간선을 모으고
// 클러스터링을 다시 하는 비용을 받아들인다. 식별자가 c1, c2… 순서대로
// 만들어지고 그 순서로 돌려주므로 커서 비교가 순서와 같다.
func communityListPayload(r *http.Request, items []communityListItem, fallback bool) map[string]any {
	limit, err := pagination.ParseLimit(r)
	if err != nil {
		limit = pagination.DefaultLimit
	}
	page, err := pagination.ParseCursorWithLimit(r.URL.Query().Get("cursor"), limit, communityKeys)
	if err != nil {
		page, _ = pagination.ParseCursorWithLimit("", pagination.DefaultLimit, communityKeys)
	}

	kept := make([]communityListItem, 0, len(items))
	for _, it := range items {
		if !page.After([]string{it.ID}) {
			continue
		}
		kept = append(kept, it)
	}
	hasMore := page.HasMore(len(kept))
	if len(kept) > page.Limit() {
		kept = kept[:page.Limit()]
	}

	next := ""
	if hasMore && len(kept) > 0 {
		next = pagination.CursorOf(communityKeys, []string{kept[len(kept)-1].ID}, []bool{false})
	}

	note := "커뮤니티 클러스터링 — Louvain 모듈러리티 최적화 (지시 13)"
	if fallback {
		note = "커뮤니티 클러스터링 노드 수 초과 — 유형 분포로 대체"
	}
	return map[string]any{
		"items":      kept,
		"count":      len(kept),
		"nextCursor": pagination.NilIfEmpty(next),
		"hasMore":    hasMore,
		"meta":       map[string]any{"note": note},
	}
}

// communityColor는 커뮤니티 번호에 고정 팔레트에서 색상을 배정한다.
func communityColor(commNum int) string {
	palette := []string{
		"#2563eb", // 파랑
		"#16a34a", // 초록
		"#dc2626", // 빨강
		"#9333ea", // 보라
		"#ea580c", // 주황
		"#0891b2", // 청록
		"#c026d3", // 분홍
		"#65a30d", // 연두
	}
	return palette[(commNum-1)%len(palette)]
}

// SearchComplex는 조건이 복잡한 검색을 처리한다 (POST /search — R-SEA-5).
// 본문 JSON: { q, buckets[], confidence, types[], tags[], limit }.
// GET 검색과 동일한 파사드 파이프라인을 재사용한다.
func (h *Handler) SearchComplex(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Q          string   `json:"q"`
		Buckets    []string `json:"buckets"`
		Confidence string   `json:"confidence"`
		Types      []string `json:"types"`
		Tags       []string `json:"tags"`
		Limit      int      `json:"limit"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// GET 검색과 동일 파사드 — 쿼리 파라미터로 변환해 재사용
	params := url.Values{}
	if req.Q != "" {
		params.Set("q", req.Q)
	} else {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "q 파라미터가 필요합니다."
		problem.Write(w, p)
		return
	}
	if req.Confidence != "" {
		params.Set("confidence", req.Confidence)
	}
	if req.Limit > 0 && req.Limit <= 200 {
		params.Set("limit", strconv.Itoa(req.Limit))
	}
	if len(req.Buckets) > 0 {
		params.Set("buckets", strings.Join(req.Buckets, ","))
	}

	// GET Search 재사용 — 쿼리 파라미터를 주입한 요청으로 핸들러 호출
	fakeReq := r.Clone(r.Context())
	fakeReq.URL = &url.URL{Path: r.URL.Path, RawQuery: params.Encode()}
	h.Search(w, fakeReq)
}

// ── 수동 링크 생성 (§4.4 POST — Q5) ──────────────────────────────────────

// CreateLink는 수동 링크를 생성한다 (POST /nodes/{gid}/links — Q5).
// 원본 원칙(P1): 링크는 원본 마크다운에 기록된다 — 그래프는 파생물.
// 기록 위치: ws-local/links/{버킷ID}.md 에 gid 참조 형식으로 추가.
// 지시 36 A2: 기록 파일에 쓴 뒤 같은 요청 안에서 그래프에 간선을 삽입한다.
// 순서는 원본(파일) 먼저, 그래프 나중 — 그래프 반영에 실패하면 파일 기록은
// 유지하고 502를 돌려준다. 스토어 재구축 시 링크 기록 파일에서 다시 넣진다.
func (h *Handler) CreateLink(w http.ResponseWriter, r *http.Request) {
	gid := pathparam.Get(r, "gid")
	if gid == "" {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	var req struct {
		TargetGID string `json:"targetGid"`
		LinkType  string `json:"linkType"`
		Note      string `json:"note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}
	if req.TargetGID == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "targetGid가 필요합니다."
		problem.Write(w, p)
		return
	}
	if !isValidGID(gid) || !isValidGID(req.TargetGID) {
		p := problem.New(problem.CodeInvalidGID, http.StatusBadRequest)
		p.Detail = "잘못된 gid 형식입니다."
		problem.Write(w, p)
		return
	}

	bucketID := extractBucketFromGID(gid)
	if bucketID == "" {
		problem.Write(w, problem.New(problem.CodeInvalidGID, http.StatusBadRequest))
		return
	}

	// 지시 35: 자기 자신으로의 링크 거부 — 사이클 생성 방지.
	// 자기 자신 링크는 그래프에 무의미하고 검증 큐·탐색을 어색하게 만들므로 거부한다.
	if gid == req.TargetGID {
		p := problem.New(problem.CodeUnprocessable, http.StatusUnprocessableEntity)
		p.Detail = "자기 자신으로의 링크는 생성할 수 없습니다."
		problem.Write(w, p)
		return
	}

	// 지시 36 A2: 소스·대상 노드가 그래프에 있는지 확인한다.
	// 없으면 파일에 아무것도 쓰지 않고 404를 돌려준다 (없는 대상을 가리키는 링크 금지).
	// 소스는 소스 버킷 스토어에서, 대상은 대상 버킷 스토어에서 확인한다.
	// 크로스 버킷 대상이면 대상 버킷 스토어, 같은 버킷이면 같은 스토어에서 확인한다.
	srcBucket := extractBucketFromGID(gid)
	dstBucket := extractBucketFromGID(req.TargetGID)
	if srcBucket == "" || dstBucket == "" {
		problem.Write(w, problem.New(problem.CodeInvalidGID, http.StatusBadRequest))
		return
	}
	if !h.nodeExists(r, srcBucket, gid) {
		p := problem.New(problem.CodeNodeNotFound, http.StatusNotFound)
		p.Detail = "소스 노드를 그래프에서 찾을 수 없습니다: " + gid
		problem.Write(w, p)
		return
	}
	if !h.nodeExists(r, dstBucket, req.TargetGID) {
		p := problem.New(problem.CodeNodeNotFound, http.StatusNotFound)
		p.Detail = "대상 노드를 그래프에서 찾을 수 없습니다: " + req.TargetGID
		problem.Write(w, p)
		return
	}

	// 지시 35: 중복 링크 거부 — 같은 소스·대상·유형이 이미 기록돼 있으면 409.
	// 링크의 상태 원본은 원본 마크다운 기록 파일이다 (명세 §4.4). 파일에 같은 조합의 줄이 있으면 중복으로 본다.
	linkDir := h.linkDir()
	if err := os.MkdirAll(linkDir, 0o755); err != nil {
		h.log.Error("링크 디렉토리 생성 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	linkFile := filepath.Join(linkDir, bucketID+".md")

	if existing, err := os.ReadFile(linkFile); err == nil {
		if lineExists(string(existing), gid, req.TargetGID, req.LinkType) {
			p := problem.New(problem.CodeBucketNotEmpty, http.StatusConflict)
			p.Detail = "이미 같은 링크(소스·대상·유형)가 기록돼 있습니다."
			problem.Write(w, p)
			return
		}
	} else if !os.IsNotExist(err) {
		h.log.Error("링크 기록 파일 읽기 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}

	createdAt := nowISO()
	linkLine := formatLinkLineV2(gid, req.TargetGID, req.LinkType, req.Note, createdAt)
	f, err := os.OpenFile(linkFile, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		h.log.Error("링크 파일 열기 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if _, err := f.WriteString(linkLine + "\n"); err != nil {
		_ = f.Close()
		h.log.Error("링크 기록 실패", err)
		problem.Write(w, problem.New(problem.CodeInternalError, http.StatusInternalServerError))
		return
	}
	if err := f.Close(); err != nil {
		h.log.Error("링크 파일 닫기 실패", err)
	}

	// 지시 36 A2: 기록 후 같은 요청 안에서 그래프에 간선을 삽입한다 (지시 32의 간선 쓰기 패턴 재사용).
	// 간선 쓰기는 멱등(MERGE)이고 값은 --param으로 넘긴다. 속성: 유형·신뢰도 EXTRACTED·출처 manual·생성 시각.
	// 실패하면 파일 기록은 유지하고 502 — 재구축 시 링크 기록 파일에서 다시 반영된다.
	if err := h.upsertManualLink(r.Context(), bucketID, []graphstore.ManualEdgeInput{{
		SrcGID:    gid,
		DstGID:    req.TargetGID,
		EdgeType:  defaultString(req.LinkType, "LINKS_TO"),
		CreatedAt: createdAt,
	}}); err != nil {
		h.log.Error("수동 링크 그래프 반영 실패", err)
		p := problem.New(problem.CodeStoreUnavailable, http.StatusBadGateway)
		p.Detail = "기록은 저장됨, 그래프 반영 실패 — 스토어 재구축으로 반영됨"
		problem.Write(w, p)
		return
	}

	// 위키 자동 재생성 트리거 (지시 12-B) — 수동 링크 생성은 그래프 변경
	if h.wikiTrigger != nil {
		h.wikiTrigger.Request(bucketID)
	}

	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"sourceGid": gid,
		"targetGid": req.TargetGID,
		"linkType":  defaultString(req.LinkType, "LINKS_TO"),
		"recorded":  linkFile,
		"note":      "원본 마크다운에 기록됨 — 그래프에 즉시 반영됨 (재구축 시 기록 파일에서 복원)",
	})
}

// nodeExists는 버킷 스토어에 gid 노드가 있는지 확인한다 (지시 36 A2 사전 검증).
// 화이트리스트 뷰 node_detail을 쓴다 — 결과가 없으면 없는 것이다.
// 스토어 조회 실패는 존재하지 않는 것으로 보지 않고 false를 반환한다
// (검증 실패는 파일 기록 전에 막는 것이 목적이므로, 스토어 문제가 있으면 링크 생성을 막는다).
func (h *Handler) nodeExists(r *http.Request, bucketID, gid string) bool {
	results, err := h.stores.Query(r.Context(), bucketID, "node_detail", map[string]any{"gid": gid})
	if err != nil {
		h.log.Error("노드 존재 확인 실패", err)
		return false
	}
	return len(results) > 0
}

// 링크 기록 파일 기본 위치 — 테스트에서 임시 경로로 바꿔 쓰기 위한 전역 변수다.
// 수동 링크는 원본 마크다운({버킷ID}.md)에 기록되는 방식이고 재색인 전까지 그래프에
// 반영되지 않는 것이 설계다(명세 §4.4). 이 파일이 링크의 상태 원본이다.
var defaultLinksDir = "ws-local/links"

// lineExists는 링크 기록 파일에 같은 (소스, 대상, 유형) 줄이 있는지 확인한다.
// 중복 판정 기준: 소스·대상·유형 조합이 같으면 같은 링크다 (유형이 다르면 다른 링크).
// 형식: "- 링크: {소스} → {대상} ({유형}) — {노트}" (유형·노트 없으면 생략).
func lineExists(content, sourceGID, targetGID, linkType string) bool {
	wantType := linkType
	if wantType == "" {
		wantType = "LINKS_TO"
	}
	for _, line := range strings.Split(content, "\n") {
		if !strings.HasPrefix(line, "- 링크: ") {
			continue
		}
		// "- 링크: {소스} → {대상}" 또는 "- 링크: {소스} → {대상} ({유형})" 또는 "… — {노트}"
		rest := strings.TrimPrefix(line, "- 링크: ")
		if !strings.HasPrefix(rest, sourceGID+" → "+targetGID) {
			continue
		}
		after := strings.TrimPrefix(rest, sourceGID+" → "+targetGID)
		if after == "" {
			// 유형 생략 = LINKS_TO 기본
			if wantType == "LINKS_TO" {
				return true
			}
			continue
		}
		if strings.HasPrefix(after, " ("+wantType+")") || after == " ("+wantType+")" {
			return true
		}
		if strings.HasPrefix(after, " ("+wantType+") —") || strings.HasPrefix(after, " ("+wantType+")-") {
			return true
		}
	}
	return false
}

// isValidGID는 gid 형식 검증 — is_gid와 동일 규칙 ([A-Za-z0-9_-]+ 3파트).
func isValidGID(gid string) bool {
	parts := strings.Split(gid, ":")
	if len(parts) != 3 {
		return false
	}
	for _, p := range parts {
		if p == "" {
			return false
		}
		for _, c := range p {
			if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
				(c >= '0' && c <= '9') || c == '_' || c == '-') {
				return false
			}
		}
	}
	return true
}

// formatLinkLine은 링크 기록 한 줄을 생성한다 — 마크다운 목록 형식.
func formatLinkLine(sourceGID, targetGID, linkType, note string) string {
	line := "- 링크: " + sourceGID + " → " + targetGID
	if linkType != "" && linkType != "LINKS_TO" {
		line += " (" + linkType + ")"
	}
	if note != "" {
		line += " — " + note
	}
	return line
}

// defaultString은 빈 문자열이면 기본값을 반환한다.
func defaultString(s, def string) string {
	if s == "" {
		return def
	}
	return s
}

// ── 코드 심볼 (§4.4 — R-VIS-4) ────────────────────────────────────────────

// SymbolCalls는 심볼의 호출 체인을 반환한다 (GET /code/symbols/{gid}/calls).
// 호출자(이 심볼을 부르는 대상)와 피호출(이 심볼이 부르는 대상)을 CALLS 엣지 기준 반환.
// 각 홉의 해소 방식(tree-sitter·LSP 결정적 해소 / 추론 계약 매칭)은 후속 — 현재는 엣지 메타만.
func (h *Handler) SymbolCalls(w http.ResponseWriter, r *http.Request) {
	gid := pathparam.Get(r, "gid")
	if gid == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "gid가 필요합니다."
		problem.Write(w, p)
		return
	}

	bucketID := extractBucketFromGID(gid)
	if bucketID == "" {
		problem.Write(w, problem.New(problem.CodeInvalidGID, http.StatusBadRequest))
		return
	}

	// 쪽 나누기 규칙만 맞춘다 (지시 97 D-83 (나)②). 스토어 쿼리에 정렬이 없어
	// 순서가 결정적이지 않으므로 커서로 자를 수 없다 — 정렬을 덧붙이면 기존
	// 순서를 바꾸는 것이 된다. nextCursor는 항상 null, hasMore은 잘렸는지.
	limit, err := pagination.ParseLimit(r)
	if err != nil {
		problem.Write(w, problem.New(problem.CodeValidationFailed, http.StatusBadRequest))
		return
	}

	// 피호출 — 이 심볼에서 나가는 CALLS 엣지 (지시 18-6: 유형 필터)
	// 지시 56 W1: 스토어 파일 없음은 조회 실패가 아니라 빈 그래프다 — 빈 결과로
	// 내려야 한다 (형제 연산 SymbolImpact와 같은 규칙). 다른 오류만 503.
	callees, err := h.stores.Query(r.Context(), bucketID, "links_typed", map[string]any{
		"gid":   gid,
		"type":  "CALLS",
		"limit": limit,
	})
	if err != nil {
		if h.storeReadFailed(w, "피호출 조회 실패", err) {
			return
		}
		callees = nil // 지시 56 W1: 스토어 파일 없음 — 빈 결과
	}

	// 호출자 — 이 심볼로 들어오는 CALLS 엣지 (지시 18-6: 유형 필터)
	callers, err := h.stores.Query(r.Context(), bucketID, "backlinks_typed", map[string]any{
		"gid":   gid,
		"type":  "CALLS",
		"limit": limit,
	})
	if err != nil {
		if h.storeReadFailed(w, "호출자 조회 실패", err) {
			return
		}
		callers = nil // 지시 56 W1: 스토어 파일 없음 — 빈 결과
	}
	if callers == nil {
		callers = []graphstore.NodeResult{}
	}
	if callees == nil {
		callees = []graphstore.NodeResult{}
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"gid":     gid,
		"callers": callers,
		"callees": callees,
		"count":   len(callers) + len(callees),
		"meta": map[string]any{
			"note": "호출자=이 심볼을 부르는 대상, 피호출=이 심볼이 부르는 대상. 해소 방식 구분 표시는 후속 (R-VIS-4)",
		},
	})
}

// SymbolImpact는 심볼의 영향 범위(blast radius)를 반환한다 (GET /code/symbols/{gid}/impact).
// 호출자 체인을 재귀 탐색해 영향을 받는 심볼 집합을 반환한다.
// 깊이는 depth 파라미터로 제한 (기본 2, 최대 5).
func (h *Handler) SymbolImpact(w http.ResponseWriter, r *http.Request) {
	gid := pathparam.Get(r, "gid")
	if gid == "" {
		p := problem.New(problem.CodeValidationFailed, http.StatusBadRequest)
		p.Detail = "gid가 필요합니다."
		problem.Write(w, p)
		return
	}

	bucketID := extractBucketFromGID(gid)
	if bucketID == "" {
		problem.Write(w, problem.New(problem.CodeInvalidGID, http.StatusBadRequest))
		return
	}

	depth := 2
	if d := r.URL.Query().Get("depth"); d != "" {
		if parsed, err := strconv.Atoi(d); err == nil && parsed > 0 && parsed <= 5 {
			depth = parsed
		}
	}

	// 호출자 체인 재귀 수집 — 방문 집합으로 순환 방지
	visited := map[string]bool{gid: true}
	frontier := []string{gid}
	impacted := []map[string]any{}

	for level := 0; level < depth && len(frontier) > 0; level++ {
		next := []string{}
		for _, cur := range frontier {
			callers, err := h.stores.Query(r.Context(), bucketID, "backlinks_typed", map[string]any{
				"gid":   cur,
				"type":  "CALLS",
				"limit": 100,
			})
			if err != nil {
				h.log.Error("영향 범위 조회 실패", err)
				continue
			}
			for _, c := range callers {
				if visited[c.GID] {
					continue
				}
				visited[c.GID] = true
				impacted = append(impacted, map[string]any{
					"gid":       c.GID,
					"label":     c.Label,
					"depth":     level + 1,
					"viaCaller": true,
				})
				next = append(next, c.GID)
			}
		}
		frontier = next
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"gid":      gid,
		"impacted": impacted,
		"count":    len(impacted),
		"depth":    depth,
		"meta": map[string]any{
			"note": "호출자 체인 재귀 탐색 결과 — 깊이는 depth 파라미터 (기본 2, 최대 5)",
		},
	})
}
