// Package graphstore는 Relate 스토어 접근을 캡슐화한다.
// 설계: 버킷당 스토어 1개 (요구사항 §2, 확정 D3 매핑 계층 유지)
// 조회는 화이트리스트 뷰 쿼리 (확정 T-1) — 원시 Cypher 중계 금지.
//
// Relate CLI(v1.5.0)를 exec로 호출한다 — Go 클라이언트(cgo)보다 배포가 단순하고
// 보안 가이드 M-6이 허용하는 방식이다.
package graphstore

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// 오류 정의.
var (
	// ErrStoreBusy는 스토어가 다른 작업 중일 때 (409, R-STORE).
	ErrStoreBusy = fmt.Errorf("graphstore: 스토어 사용 중")

	// ErrStoreNotFound는 스토어 파일이 아직 없을 때 (지시 56 W1).
	// 버킷을 만들고 인제스트를 한 번도 하지 않으면 스토어 파일이 없다.
	// 이건 의존성 문제가 아니라 그래프가 비어 있는 상태다 — 조회를 실패로
	// 부르면 없는 버킷이 503이 되고 명세(404 node-not-found·빈 결과)와 어긋난다.
	// 호출자는 errors.Is로 구분해 빈 결과로 취급한다.
	ErrStoreNotFound = fmt.Errorf("graphstore: 스토어 파일 없음")
)

// 잠김 재시도 설정.
//
// 왜 재시도가 필요한가 (지시 53 통합 테스트가 caught한 결함 6):
// 커밋·검수 판정·백업은 끝나면 태그 재계산·위키 재생성·복원을 비동기로 요청한다
// (지시 28 D-15, 지시 12-B, 지시 27). 그 작업이 스토어 파일을 여는 동안
// 같은 스토어를 읽으려는 요청이 들어오면 Relate가 "storage locked"로 거부한다.
// 이 오류를 그대로 올리면 호출자는 '조회 실패'로만 보고, 검색은 그 버킷을
// 조용히 빠뜨려 부분 결과를 낸다 — 노드가 있어도 결과 0건이 나오고
// 사용자는 "적재가 실패했다"고 판단한다.
// 잠김은 트리거 작업이 끝날 때 풀리므로 짧게 몇 번만 기다리면 살아난다.

// busyAttempts는 잠김에 대해 시도하는 횟수다.
const busyAttempts = 6

// busyBackoff는 각 시도 사이 대기 시간이다 — 합계 1초를 조금 넘는다.
// [0]은 첫 시도 앞이라 0이다 (지연 없이 바로 한 번 부른다).
var busyBackoff = [...]time.Duration{
	0,
	20 * time.Millisecond,
	50 * time.Millisecond,
	100 * time.Millisecond,
	300 * time.Millisecond,
	500 * time.Millisecond,
}

// retryOnBusy는 잠김(ErrStoreBusy)일 때만 짧게 재시도한다.
// 다른 오류는 즉시 반환하고, 컨텍스트가 끝나면 그 시점에 멈춘다.
// 마지막 시도까지 잠기면 원래 오류를 그대로 올린다 (호출자의 처리 방식 유지).
func retryOnBusy(ctx context.Context, fn func() error) error {
	var lastErr error
	for i := 0; i < busyAttempts; i++ {
		lastErr = fn()
		if lastErr == nil || !errors.Is(lastErr, ErrStoreBusy) {
			return lastErr
		}
		if busyBackoff[i] > 0 {
			select {
			case <-ctx.Done():
				return lastErr // 취소되면 기다리지 않고 지금 오류를 올림
			case <-time.After(busyBackoff[i]):
			}
		}
	}
	return lastErr
}

// 기본 설정.
const defaultTimeout = 10 * time.Second

// 지시 55 V4: 조회용 스토어 파일 확인.
// relate는 없는 경로를 주면 새로 만들고 종결시킨다 — 조회만 하려고 남의 폴더에
// 빈 .rl이 쌓이고, 그 폴더를 정리하는 테스트가 실패한다 (흐름 A 임시 폴더).
// 쓰기는 호출자가 파일을 만드는 것이라 이 확인을 타지 않는다.
func (m *StoreManager) statForRead(storePath string) error {
	_, err := os.Stat(storePath)
	if err == nil {
		return nil
	}
	if errors.Is(err, fs.ErrNotExist) {
		// 경로는 오류 문구에 싣는다 — 서버 로그에서만 본다. 응답 본문에는
		// 이 오류를 상태 코드로만 내리고 경로는 싣지 않는다 (지시 56 W2).
		return fmt.Errorf("%w: %s", ErrStoreNotFound, storePath)
	}
	return fmt.Errorf("graphstore: 스토어 확인 실패: %w", err)
}

// StoreManager는 버킷별 Relate 스토어를 관리한다.
type StoreManager struct {
	storeDir string
	timeout  time.Duration
	// queryHook은 테스트용 쿼리 후킹 (지시 37 — 실패 주입). nil이면 정상 실행.
	// 반환값: (결과, 에러). 에러를 반환하면 쿼리를 실행하지 않고 에러로 처리한다.
	queryHook func(bucketID, viewName string) ([]NodeResult, error)
	// queryHookWithParams는 매개변수까지 받는 테스트용 훅 (지시 103 D-89).
	// nil이면 기존 queryHook을 쓰고, 그것도 nil이면 정상 실행.
	// 기존 SetQueryHook과 그것을 쓰는 테스트는 그대로 둔다 — 새 훅이 우선한다.
	queryHookWithParams func(bucketID, viewName string, params map[string]any) ([]NodeResult, error)
}

// SetQueryHook은 테스트용 쿼리 후킹을 주입한다 (지시 37 — 스토어 실패 주입 테스트용).
func (m *StoreManager) SetQueryHook(fn func(bucketID, viewName string) ([]NodeResult, error)) {
	m.queryHook = fn
}

// SetQueryHookWithParams는 매개변수까지 받는 테스트용 쿼리 후킹을 주입한다
// (지시 103 D-89 — 스토어 조회 창의 limit 동작 확인용). 기존 SetQueryHook과
// 그것을 쓰는 테스트는 그대로 둔다 — 새 훅이 있으면 새 훅이 우선한다.
// 운영 경로(훅이 nil)의 동작은 바뀌지 않는다.
func (m *StoreManager) SetQueryHookWithParams(fn func(bucketID, viewName string, params map[string]any) ([]NodeResult, error)) {
	m.queryHookWithParams = fn
}

// NewStoreManager는 스토어 디렉토리와 쿼리 타임아웃을 받아 생성한다.
// storeDir이 비어 있으면 "stores"를 사용한다.
func NewStoreManager(storeDir string, timeout time.Duration) *StoreManager {
	if storeDir == "" {
		storeDir = "stores"
	}
	if timeout == 0 {
		timeout = defaultTimeout
	}
	return &StoreManager{storeDir: storeDir, timeout: timeout}
}

// StorePath는 버킷의 스토어 파일 경로를 반환한다.
func (m *StoreManager) StorePath(bucketID string) string {
	return filepath.Join(m.storeDir, bucketID+".rl")
}

// Promote는 노드의 신뢰도 태그를 승격한다 (검수 승인 — F6, 화면 22).
// 고정 쿼리: 화이트리스트 원칙 유지 (확정 T-1) — 임의 Cypher 불가.
// 승격 규칙: 승인 시 confidenceTag = 'EXTRACTED', confidence = 1.0 (스펙 §4.6).
// 지시 64 D-50: 잠김(ErrStoreBusy) 재시도를 건다 — SET 이라 멱등이다.
// 커밋 직후 비동기 태그 재계산·위키 재생성이 스토어를 잡은 동안 승인이
// 들어오면 잠김으로 바로 실패해 502가 되던 결함을 막는다.
func (m *StoreManager) Promote(ctx context.Context, bucketID, gid, tag string, confidence float64) error {
	// 재시도 — SET 은 같은 값을 다시 써도 결과가 같으므로 멱등이다.
	return retryOnBusy(ctx, func() error {
		return promoteRun(ctx, bucketID, gid, tag, confidence, m)
	})
}

// promoteRun은 승격 쿼리를 실행한다 — 재시도 밖에서 한 번만 불린다.
// 지시 64 F2: 테스트가 잠김을 주입할 수 있게 패키지 변수로 뺐다 (공개 API 아님).
var promoteRun = func(ctx context.Context, bucketID, gid, tag string, confidence float64, m *StoreManager) error {
	return m.promoteOnce(ctx, bucketID, gid, tag, confidence)
}

// promoteOnce는 승격 쿼리를 한 번 실행한다 — 재시도는 밖이 한다 (중첩 금지).
func (m *StoreManager) promoteOnce(ctx context.Context, bucketID, gid, tag string, confidence float64) error {
	storePath := m.StorePath(bucketID)
	query := `MATCH (n) WHERE n.gid = $gid SET n.confidenceTag = $tag, n.confidence = $confidence`

	args := []string{
		"query",
		"--database", storePath,
		"--mode", "json",
		"--max-rows", "0",
		"--timeout", m.timeout.String(),
		"--param", fmt.Sprintf("gid=%s", formatParam(gid)),
		"--param", fmt.Sprintf("tag=%s", formatParam(tag)),
		"--param", fmt.Sprintf("confidence=%g", confidence),
		query,
	}

	cmd := exec.CommandContext(ctx, "relate", args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		errStr := stderr.String()
		if strings.Contains(errStr, "locked") || strings.Contains(errStr, "conflict") || strings.Contains(errStr, "Exit code 5") {
			return ErrStoreBusy
		}
		if strings.Contains(errStr, "not found") || strings.Contains(errStr, "no such file") {
			return nil // 스토어 없음 = 이미 삭제된 노드 — 검수 큐 메타데이터만 승격으로 처리
		}
		return fmt.Errorf("graphstore: 승격 실패: %w: %s", err, truncate(errStr, 200))
	}
	return nil
}

// ── 커밋 시점 적재 (지시 23 B1) ───────────────────────────────────────────

// NodeInput은 커밋 시점에 적재할 노드 입력이다.
// 요구사항 239행: gid·confidence·source·created_at 필수.
// 지시 45 D-38: 유형(Kind)·발췌(Excerpt) 추가 — 커밋 시 그래프에 저장되는 속성.
type NodeInput struct {
	GID           string  `json:"gid"`
	Label         string  `json:"label"`
	Kind          string  `json:"kind"`          // 유형 — 빈 값이면 빈 문자열로 저장
	ConfidenceTag string  `json:"confidenceTag"` // EXTRACTED | INFERRED | AMBIGUOUS
	Confidence    float64 `json:"confidence"`    // 0.0~1.0
	Source        string  `json:"source"`        // 원본 참조
	CreatedAt     string  `json:"createdAt"`     // ISO-8601 — 워커가 넣은 값
	Excerpt       string  `json:"excerpt"`       // 발췌 — 500자 상한(룰 단위), 빈 값이면 빈 문자열
}

// upsertNodeQuery는 고정 쿼리다 — MERGE로 멱등 보장 (지시 23 B1).
// 값은 반드시 --param으로 넘긴다 (쿼리 문자열에 값 이어 붙이기 금지).
// 화이트리스트 뷰가 n.name으로 검색하므로 name 속성에도 라벨을 넣는다 (스키마 일관성).
// 지시 43 D-35: 검수 결과가 재인제스트로 되돌려지지 않는다 — 이미 있는 노드는
// 구조 속성(label·name·source·createdAt)만 갱신하고
// confidenceTag·confidence는 ON CREATE(첫 적재)에서만 쓴다.
// 승인·거부·수정으로 바뀐 신뢰도 표기는 커밋이 다시 불러도 유지된다.
// 문서 잡(무작위 ULID gid)은 한 번만 적재되므로 기존 동작과 동일하다.
// 지시 45 D-38: 유형(n.type)·버킷(n.bucketId)·발췌(n.excerpt)을 구조 속성에 추가한다.
const upsertNodeQuery = `MERGE (n {gid: $gid})
ON CREATE SET n.confidenceTag = $confidenceTag, n.confidence = $confidence
SET n.label = $label, n.name = $label, n.source = $source, n.createdAt = $createdAt, n.type = $kind, n.bucketId = $bucketId, n.excerpt = $excerpt
RETURN n.gid AS gid`

// UpsertNodes는 미리보기 노드를 그래프에 적재한다 (지시 23 B1, D-3).
// 같은 gid로 두 번 불러도 노드가 하나여야 한다 (멱등 — MERGE).
// 값은 --param으로 넘긴다. 미리보기에 간선이 있으면 간선도 넣지만,
// 간선 추출은 만들지 않는다 (노드만).
func (m *StoreManager) UpsertNodes(ctx context.Context, bucketID string, nodes []NodeInput) error {
	for _, n := range nodes {
		// 잠김은 짧게 재시도한다 (읽기 경로와 같은 이유) — 커밋이 비동기 태그 재계산·
		// 위키 재생성과 겹치면 스토어가 잡혀 있고, MERGE라 재시도가 안전하다.
		if err := retryOnBusy(ctx, func() error { return m.upsertNode(ctx, bucketID, n) }); err != nil {
			return err
		}
	}
	return nil
}

// upsertNode는 노드 하나를 MERGE한다.
// 지시 23 B1: 값은 반드시 --param으로 넘긴다. --param 값은 JSON 스칼라로 파싱되므로
// 문자열은 따옴표로 감싼다 (formatParam이 처리 — 여기서는 문자열을 jsonEncode로 감쌈).
func (m *StoreManager) upsertNode(ctx context.Context, bucketID string, n NodeInput) error {
	storePath := m.StorePath(bucketID)
	// 지시 45 D-38: 유형은 빈 값이면 빈 문자열, 발췌는 500자 상한(룰 단위).
	kind := n.Kind
	if kind == "" {
		kind = ""
	}
	excerpt := n.Excerpt
	if len([]rune(excerpt)) > 500 {
		excerpt = string([]rune(excerpt)[:500])
	}
	args := []string{
		"query",
		"--database", storePath,
		"--mode", "json",
		"--max-rows", "0",
		"--timeout", m.timeout.String(),
		"--param", "gid=" + jsonQuote(n.GID),
		"--param", "label=" + jsonQuote(n.Label),
		"--param", "confidenceTag=" + jsonQuote(n.ConfidenceTag),
		"--param", fmt.Sprintf("confidence=%g", n.Confidence),
		"--param", "source=" + jsonQuote(n.Source),
		"--param", "createdAt=" + jsonQuote(n.CreatedAt),
		"--param", "kind=" + jsonQuote(kind),
		"--param", "bucketId=" + jsonQuote(bucketID),
		"--param", "excerpt=" + jsonQuote(excerpt),
	}
	args = append(args, upsertNodeQuery)

	cmd := exec.CommandContext(ctx, "relate", args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		errStr := stderr.String()
		if strings.Contains(errStr, "locked") || strings.Contains(errStr, "conflict") || strings.Contains(errStr, "Exit code 5") {
			return ErrStoreBusy
		}
		return fmt.Errorf("graphstore: 노드 적재 실패: %w: %s", err, truncate(errStr, 200))
	}
	return nil
}

// jsonQuote는 문자열을 JSON 문자열 리터럴로 감싼다 — --param 값용.
func jsonQuote(s string) string {
	b, err := json.Marshal(s)
	if err != nil {
		return `""`
	}
	return string(b)
}

// ── 간선 읽기·쓰기 (지시 32 D-23 — 마이그레이션 복사·복원) ──────────────────

// EdgeInput은 적재할 간선 한 건이다 — 양 끝은 gid로 지시한다 (관계 재바인딩의 근거, R-ID-1).
type EdgeInput struct {
	SrcGID   string `json:"srcGid"`
	DstGID   string `json:"dstGid"`
	EdgeType string `json:"edgeType"` // 빈 값이면 MERGE 시 기본 타입 사용
}

// ManualEdgeInput은 수동 링크 간선 한 건이다 (지시 36 A2) — 양 끝 gid에 더해
// 간선 속성(유형·신뢰도 태그·출처·생성 시각)을 함께 저장한다.
// 요구사항 §5.5: 모든 노드/엣지에 confidence·source·created_at 속성이 필수다.
// 수동 링크는 사람이 지정한 확정 관계라 신뢰도 태그는 EXTRACTED, 출처는 "manual"이다.
type ManualEdgeInput struct {
	SrcGID    string `json:"srcGid"`
	DstGID    string `json:"dstGid"`
	EdgeType  string `json:"edgeType"` // 빈 값이면 RELATED 기본
	CreatedAt string `json:"createdAt"`
}

// EdgeResult는 조회된 간선 한 건이다.
type EdgeResult struct {
	SrcGID   string `json:"srcGid"`
	DstGID   string `json:"dstGid"`
	EdgeType string `json:"edgeType"`
}

// 쿼리는 고정이다 — 값은 반드시 --param으로 넘긴다 (쿼리 문자열에 값 이어 붙이기 금지).
const (
	// upsertEdgeQuery는 간선을 gid 조합으로 멱등 적재한다 (MERGE 패턴).
	upsertEdgeQuery = `MATCH (a {gid: $srcGid}), (b {gid: $dstGid})
MERGE (a)-[r:RELATED]->(b)
SET r.edgeType = $edgeType`

	// upsertManualEdgeQuery는 수동 링크 간선을 속성까지 멱등 적재한다 (지시 36 A2).
	// 요구사항 §5.5 — 엣지에 confidence·source·created_at 속성이 필수이므로 함께 저장한다.
	// 지시 37 D-27: 대상이 이 스토어에 없으면 '외부 참조 노드'를 만들어 간선을 잇는다.
	// 외부 참조 노드는 gid만 갖고 external=true — 검색·통계·탐색·태그·브라우저에서 제외한다.
	// 3단계: ① 대상 존재 확인 ② 없으면 외부 참조 노드 생성 ③ 간선 MERGE (멱등).
	nodeExistsQuery = `MATCH (n {gid: $gid}) RETURN count(n) AS cnt`

	upsertExternalRefQuery = `MATCH (a {gid: $srcGid})
CREATE (b:Node {gid: $dstGid, external: true})
CREATE (a)-[:RELATED]->(b)`

	upsertManualEdgeQuery = `MATCH (a {gid: $srcGid}), (b {gid: $dstGid})
MERGE (a)-[r:RELATED]->(b)
SET r.edgeType = $edgeType, r.confidenceTag = 'EXTRACTED', r.confidence = 1.0,
    r.source = 'manual', r.createdAt = $createdAt`

	// upsertPlainEdgeQuery는 신뢰도 속성 없는 간선 MERGE다 (지시 38 F1 — 병합 보존 경로).
	upsertPlainEdgeQuery = `MATCH (a {gid: $srcGid}), (b {gid: $dstGid})
MERGE (a)-[r:RELATED]->(b)`

	// listEdgesQuery는 스토어의 전체 간선을 gid 쌍으로 읽는다.
	listEdgesQuery = `MATCH (a)-[r]->(b) RETURN a.gid AS srcGid, b.gid AS dstGid, type(r) AS edgeType`

	// countEdgesQuery는 간선 수를 센다 (무결성 검증용).
	countEdgesQuery = `MATCH ()-[r]->() RETURN count(r) AS cnt`
)

// UpsertEdges는 간선을 대상 스토어에 적재한다 (지시 32 D-23 ④ — 관계 재바인딩).
// 양 끝 gid가 대상 스토어에 있어야 하며, 없으면 그 간선은 건너뛴다.
// 값은 --param으로 넘긴다.
func (m *StoreManager) UpsertEdges(ctx context.Context, bucketID string, edges []EdgeInput) error {
	for _, e := range edges {
		// 잠김 재시도 — MERGE라 멱등이다.
		if err := retryOnBusy(ctx, func() error { return m.upsertEdge(ctx, bucketID, e) }); err != nil {
			return err
		}
	}
	return nil
}

// UpsertManualEdges는 수동 링크 간선을 속성까지 적재한다 (지시 36 A2).
// 지시 32의 간선 쓰기와 같은 MERGE 멱등 패턴 — 양 끝 gid가 스토어에 없으면 건너뛴다.
// 간선 속성(유형·신뢰도 EXTRACTED·출처 manual·생성 시각)을 함께 저장한다 (요구사항 §5.5).
// 값은 --param으로 넘긴다. 수동 링크가 이 경로를 쓴다.
func (m *StoreManager) UpsertManualEdges(ctx context.Context, bucketID string, edges []ManualEdgeInput) error {
	for _, e := range edges {
		// 잠김 재시도 — 수동 링크도 MERGE라 멱등이다.
		if err := retryOnBusy(ctx, func() error { return m.upsertManualEdge(ctx, bucketID, e) }); err != nil {
			return err
		}
	}
	return nil
}

// EnsureExternalRef는 스토어에 외부 참조 간선 하나를 만든다 (지시 38 F1 — 병합 보존용).
// 대상 노드가 없으면 외부 참조 노드(external=true)를 만들고 srcGID→dstGID 간선을 잇는다.
// 대상 노드가 이미 있으면 간선만 잇는다. 멱등 — 두 번 불러도 노드·간선이 하나.
// 수동 링크(upsertManualEdge)와 달리 신뢰도 속성을싣지 않는다 (마이그레이션 복사 경로).
// 지시 64 D-50: 잠김 재시도를 건다 — 노드 확인은 읽기, 노드·간선 생성은 MERGE라 멱등이다.
func (m *StoreManager) EnsureExternalRef(ctx context.Context, bucketID, srcGID, dstGID string) error {
	// 재시도 — 대상 확인은 읽기, 생성은 MERGE라 둘 다 재시도가 안전하다.
	return retryOnBusy(ctx, func() error {
		return externalRefRun(ctx, bucketID, srcGID, dstGID, m)
	})
}

// externalRefRun은 외부 참조 간선 하나를 만든다 — 재시도 밖에서 한 번만 불린다.
// 지시 64 F2: 테스트가 잠김을 주입할 수 있게 패키지 변수로 뺐다 (공개 API 아님).
var externalRefRun = func(ctx context.Context, bucketID, srcGID, dstGID string, m *StoreManager) error {
	return m.ensureExternalRefOnce(ctx, bucketID, srcGID, dstGID)
}

// ensureExternalRefOnce는 외부 참조 간선을 한 번 만든다 — 재시도는 밖이 한다 (중첩 금지).
func (m *StoreManager) ensureExternalRefOnce(ctx context.Context, bucketID, srcGID, dstGID string) error {
	storePath := m.StorePath(bucketID)

	// ① 대상 노드 존재 확인.
	countArgs := []string{
		"query",
		"--database", storePath,
		"--mode", "json",
		"--max-rows", "0",
		"--timeout", m.timeout.String(),
		"--param", "gid=" + jsonQuote(dstGID),
		nodeExistsQuery,
	}
	countCmd := exec.CommandContext(ctx, "relate", countArgs...)
	var countStdout, countStderr bytes.Buffer
	countCmd.Stdout = &countStdout
	countCmd.Stderr = &countStderr
	if err := countCmd.Run(); err != nil {
		errStr := countStderr.String()
		if strings.Contains(errStr, "locked") || strings.Contains(errStr, "conflict") || strings.Contains(errStr, "Exit code 5") {
			return ErrStoreBusy
		}
		return fmt.Errorf("graphstore: 대상 노드 확인 실패: %w: %s", err, truncate(errStr, 200))
	}
	targetExists := parseCountResult(countStdout.String()) > 0

	// ② 대상이 없으면 외부 참조 노드 + 간선 생성.
	if !targetExists {
		refArgs := []string{
			"query",
			"--database", storePath,
			"--mode", "json",
			"--max-rows", "0",
			"--timeout", m.timeout.String(),
			"--param", "srcGid=" + jsonQuote(srcGID),
			"--param", "dstGid=" + jsonQuote(dstGID),
			upsertExternalRefQuery,
		}
		refCmd := exec.CommandContext(ctx, "relate", refArgs...)
		var refStderr bytes.Buffer
		refCmd.Stderr = &refStderr
		if err := refCmd.Run(); err != nil {
			errStr := refStderr.String()
			if strings.Contains(errStr, "locked") || strings.Contains(errStr, "conflict") || strings.Contains(errStr, "Exit code 5") {
				return ErrStoreBusy
			}
			return fmt.Errorf("graphstore: 외부 참조 노드 생성 실패: %w: %s", err, truncate(errStr, 200))
		}
		return nil
	}

	// ③ 대상이 있으면 간선만 잇는다 (MERGE 멱등).
	edgeArgs := []string{
		"query",
		"--database", storePath,
		"--mode", "json",
		"--max-rows", "0",
		"--timeout", m.timeout.String(),
		"--param", "srcGid=" + jsonQuote(srcGID),
		"--param", "dstGid=" + jsonQuote(dstGID),
		upsertPlainEdgeQuery,
	}
	edgeCmd := exec.CommandContext(ctx, "relate", edgeArgs...)
	var edgeStderr bytes.Buffer
	edgeCmd.Stderr = &edgeStderr
	if err := edgeCmd.Run(); err != nil {
		errStr := edgeStderr.String()
		if strings.Contains(errStr, "locked") || strings.Contains(errStr, "conflict") || strings.Contains(errStr, "Exit code 5") {
			return ErrStoreBusy
		}
		return fmt.Errorf("graphstore: 간선 적재 실패: %w: %s", err, truncate(errStr, 200))
	}
	return nil
}

// upsertManualEdge는 수동 링크 간선 하나를 MATCH+MERGE로 적재한다.
// 지시 37 D-27: 대상 노드가 이 스토어에 없으면 외부 참조 노드를 먼저 만든다 (3단계 — 멱등).
func (m *StoreManager) upsertManualEdge(ctx context.Context, bucketID string, e ManualEdgeInput) error {
	storePath := m.StorePath(bucketID)
	edgeType := e.EdgeType
	if edgeType == "" {
		edgeType = "RELATED"
	}

	// ① 대상 노드 존재 확인 (지시 37 D-27).
	countArgs := []string{
		"query",
		"--database", storePath,
		"--mode", "json",
		"--max-rows", "0",
		"--timeout", m.timeout.String(),
		"--param", "gid=" + jsonQuote(e.DstGID),
		nodeExistsQuery,
	}
	countCmd := exec.CommandContext(ctx, "relate", countArgs...)
	var countStdout, countStderr bytes.Buffer
	countCmd.Stdout = &countStdout
	countCmd.Stderr = &countStderr
	if err := countCmd.Run(); err != nil {
		errStr := countStderr.String()
		if strings.Contains(errStr, "locked") || strings.Contains(errStr, "conflict") || strings.Contains(errStr, "Exit code 5") {
			return ErrStoreBusy
		}
		return fmt.Errorf("graphstore: 대상 노드 확인 실패: %w: %s", err, truncate(errStr, 200))
	}
	targetExists := parseCountResult(countStdout.String()) > 0

	// ② 대상이 없으면 외부 참조 노드 생성 (지시 37 D-27).
	if !targetExists {
		refArgs := []string{
			"query",
			"--database", storePath,
			"--mode", "json",
			"--max-rows", "0",
			"--timeout", m.timeout.String(),
			"--param", "srcGid=" + jsonQuote(e.SrcGID),
			"--param", "dstGid=" + jsonQuote(e.DstGID),
			upsertExternalRefQuery,
		}
		refCmd := exec.CommandContext(ctx, "relate", refArgs...)
		var refStderr bytes.Buffer
		refCmd.Stderr = &refStderr
		if err := refCmd.Run(); err != nil {
			errStr := refStderr.String()
			if strings.Contains(errStr, "locked") || strings.Contains(errStr, "conflict") || strings.Contains(errStr, "Exit code 5") {
				return ErrStoreBusy
			}
			return fmt.Errorf("graphstore: 외부 참조 노드 생성 실패: %w: %s", err, truncate(errStr, 200))
		}
	}

	// ③ 간선 MERGE + 속성 저장 (기존 Same 패턴).
	args := []string{
		"query",
		"--database", storePath,
		"--mode", "json",
		"--max-rows", "0",
		"--timeout", m.timeout.String(),
		"--param", "srcGid=" + jsonQuote(e.SrcGID),
		"--param", "dstGid=" + jsonQuote(e.DstGID),
		"--param", "edgeType=" + jsonQuote(edgeType),
		"--param", "createdAt=" + jsonQuote(e.CreatedAt),
		upsertManualEdgeQuery,
	}

	cmd := exec.CommandContext(ctx, "relate", args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		errStr := stderr.String()
		if strings.Contains(errStr, "locked") || strings.Contains(errStr, "conflict") || strings.Contains(errStr, "Exit code 5") {
			return ErrStoreBusy
		}
		return fmt.Errorf("graphstore: 수동 링크 간선 적재 실패: %w: %s", err, truncate(errStr, 200))
	}
	return nil
}

// parseCountResult는 카운트 쿼리 결과를 파싱한다 — 첫 행의 첫 숫자 컬럼.
func parseCountResult(stdout string) int64 {
	var envelope struct {
		Data []struct {
			Cnt int64 `json:"cnt"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(stdout), &envelope); err != nil {
		return 0
	}
	if len(envelope.Data) == 0 {
		return 0
	}
	return envelope.Data[0].Cnt
}

// upsertEdge는 간선 하나를 MATCH+MERGE로 적재한다.
func (m *StoreManager) upsertEdge(ctx context.Context, bucketID string, e EdgeInput) error {
	storePath := m.StorePath(bucketID)
	edgeType := e.EdgeType
	if edgeType == "" {
		edgeType = "RELATED"
	}
	args := []string{
		"query",
		"--database", storePath,
		"--mode", "json",
		"--max-rows", "0",
		"--timeout", m.timeout.String(),
		"--param", "srcGid=" + jsonQuote(e.SrcGID),
		"--param", "dstGid=" + jsonQuote(e.DstGID),
		"--param", "edgeType=" + jsonQuote(edgeType),
		upsertEdgeQuery,
	}

	cmd := exec.CommandContext(ctx, "relate", args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		errStr := stderr.String()
		if strings.Contains(errStr, "locked") || strings.Contains(errStr, "conflict") || strings.Contains(errStr, "Exit code 5") {
			return ErrStoreBusy
		}
		return fmt.Errorf("graphstore: 간선 적재 실패: %w: %s", err, truncate(errStr, 200))
	}
	return nil
}

// edgeRow는 간선 조회 쿼리의 행이다.
type edgeRow struct {
	SrcGID   string `json:"srcGid"`
	DstGID   string `json:"dstGid"`
	EdgeType string `json:"edgeType"`
}

// ListEdges는 스토어의 전체 간선을 읽는다 (지시 32 D-23 ④ — 복사원 수집).
// 내부 전용 고정 쿼리다 — 화이트리스트 원칙(T-1)상 외부 뷰로 노출하지 않는다.
// 지시 64 D-50: 잠김 재시도를 건다 — 읽기라 당연히 안전하다.
func (m *StoreManager) ListEdges(ctx context.Context, bucketID string) ([]EdgeResult, error) {
	// 재시도 — 읽기라 재시도가 안전하다.
	var rows []edgeRow
	if err := retryOnBusy(ctx, func() error {
		got, err := edgeRowsRun(ctx, bucketID, listEdgesQuery, m)
		rows = got
		return err
	}); err != nil {
		return nil, err
	}
	out := make([]EdgeResult, 0, len(rows))
	for _, r := range rows {
		out = append(out, EdgeResult{SrcGID: r.SrcGID, DstGID: r.DstGID, EdgeType: r.EdgeType})
	}
	return out, nil
}

// edgeRowsRun은 간선 쿼리를 실행한다 — 재시도 밖에서 한 번만 불린다.
// 지시 64 F2: 테스트가 잠김을 주입할 수 있게 패키지 변수로 뺐다 (공개 API 아님).
var edgeRowsRun = func(ctx context.Context, bucketID, query string, m *StoreManager) ([]edgeRow, error) {
	return m.queryEdgeRows(ctx, bucketID, query)
}

// CountEdges는 스토어의 간선 수를 반환한다 (무결성 검증용 — 지시 32 D-23 ⑤).
// 지시 64 D-50: 잠김 재시도를 건다 — 읽기라 당연히 안전하다.
func (m *StoreManager) CountEdges(ctx context.Context, bucketID string) (int64, error) {
	// 재시도 — 읽기라 재시도가 안전하다.
	var count int64
	if err := retryOnBusy(ctx, func() error {
		got, err := countEdgesRun(ctx, bucketID, m)
		count = got
		return err
	}); err != nil {
		return 0, err
	}
	return count, nil
}

// countEdgesRun은 간선 수를 세는 쿼리를 실행한다 — 재시도 밖에서 한 번만 불린다.
// 지시 64 F2: 테스트가 잠김을 주입할 수 있게 패키지 변수로 뺐다 (공개 API 아님).
var countEdgesRun = func(ctx context.Context, bucketID string, m *StoreManager) (int64, error) {
	return m.countEdgesOnce(ctx, bucketID)
}

// countEdgesOnce는 간선 수 쿼리를 한 번 실행한다 — 재시도는 밖이 한다 (중첩 금지).
func (m *StoreManager) countEdgesOnce(ctx context.Context, bucketID string) (int64, error) {
	storePath := m.StorePath(bucketID)
	// 지시 55 V4: 조회만 하려고 빈 파일을 만들지 않는다 (상세 주석은 statForRead).
	if err := m.statForRead(storePath); err != nil {
		return 0, err
	}
	args := []string{
		"query",
		"--database", storePath,
		"--mode", "json",
		"--max-rows", "0",
		"--timeout", m.timeout.String(),
		countEdgesQuery,
	}

	cmd := exec.CommandContext(ctx, "relate", args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		errStr := stderr.String()
		if strings.Contains(errStr, "locked") || strings.Contains(errStr, "conflict") || strings.Contains(errStr, "Exit code 5") {
			return 0, ErrStoreBusy
		}
		if strings.Contains(errStr, "not found") || strings.Contains(errStr, "no such file") {
			return 0, nil // 스토어 없음 = 간선 0건
		}
		return 0, fmt.Errorf("graphstore: 간선 카운트 실패: %w: %s", err, truncate(errStr, 200))
	}

	var envelope struct {
		Data []countRow `json:"data"`
	}
	if err := json.Unmarshal(stdout.Bytes(), &envelope); err != nil {
		return 0, fmt.Errorf("graphstore: 간선 카운트 파싱 실패: %w", err)
	}
	if len(envelope.Data) == 0 {
		return 0, nil
	}
	return envelope.Data[0].Cnt, nil
}

// queryEdgeRows는 내부 전용 간선 쿼리를 실행한다 — 고정 쿼리만 사용 (T-1).
func (m *StoreManager) queryEdgeRows(ctx context.Context, bucketID, query string) ([]edgeRow, error) {
	storePath := m.StorePath(bucketID)
	// 지시 55 V4: 조회만 하려고 빈 파일을 만들지 않는다 (상세 주석은 statForRead).
	if err := m.statForRead(storePath); err != nil {
		return nil, err
	}
	args := []string{
		"query",
		"--database", storePath,
		"--mode", "json",
		"--max-rows", "0",
		"--timeout", m.timeout.String(),
		query,
	}

	cmd := exec.CommandContext(ctx, "relate", args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		errStr := stderr.String()
		if strings.Contains(errStr, "locked") || strings.Contains(errStr, "conflict") || strings.Contains(errStr, "Exit code 5") {
			return nil, ErrStoreBusy
		}
		if strings.Contains(errStr, "not found") || strings.Contains(errStr, "no such file") {
			return nil, nil // 스토어 없음 = 간선 0건
		}
		return nil, fmt.Errorf("graphstore: 간선 쿼리 실패: %w: %s", err, truncate(errStr, 200))
	}

	var envelope struct {
		Data []edgeRow `json:"data"`
	}
	if err := json.Unmarshal(stdout.Bytes(), &envelope); err != nil {
		return nil, fmt.Errorf("graphstore: 간선 결과 파싱 실패: %w", err)
	}
	return envelope.Data, nil
}

// countRow는 카운트 쿼리의 행이다 (cnt 컬럼).
type countRow struct {
	Cnt int64 `json:"cnt"`
}

// ── 화이트리스트 뷰 (확정 T-1) ────────────────────────────────────────────
// 이 목록에 없는 뷰 이름은 거부한다. 원시 Cypher 중계 금지.

var allowedViews = map[string]string{
	// 지시 37 D-27: 외부 참조 노드(external=true)는 검색·통계·탐색·태그·브라우저에서 제외한다.
	// 지시 102 D-88: 검색은 점수가 Go에서 계산되므로 조회문은 gid 순으로만 정렬한다.
	// 이웃·역링크·링크(typed 포함)는 라벨, gid 순으로 정렬한다 — 결정적 순서를
	// 스토어 차원에서 보장해 창(5000건)이 잘려도 앞쪽이 유지되게 한다.
	"search_nodes":    `MATCH (n) WHERE n.external IS NULL AND n.name CONTAINS $q AND ($confidence = 'all' OR n.confidenceTag <> 'AMBIGUOUS') RETURN n.gid AS gid, n.name AS label, n.type AS type, n.bucketId AS bucketId, n.confidenceTag AS confidenceTag, n.confidence AS confidence, n.source AS source, n.excerpt AS excerpt ORDER BY n.gid ASC LIMIT $limit`,
	"count_ambiguous": `MATCH (n) WHERE n.external IS NULL AND n.name CONTAINS $q AND n.confidenceTag = 'AMBIGUOUS' RETURN count(n) AS cnt`,
	"node_detail":     `MATCH (n) WHERE n.gid = $gid RETURN n.gid AS gid, n.name AS label, n.type AS type, n.bucketId AS bucketId, n.confidenceTag AS confidenceTag, n.confidence AS confidence, n.source AS source, n.excerpt AS excerpt, n.createdAt AS createdAt`,
	// 지시 37 D-27: links/backlinks/neighbors는 대상이 외부 참조여도 보여준다 —
	// 대상 버킷 스토어에서 정보를 읽어 채우거나 dangling으로 표시한다 (제외 대상 아님).
	// 지시 225: 엣지 유형은 속성 r.edgeType에 있다 (MERGE 시 라벨은 RELATED 고정).
	// 속성이 없으면 라벨(RELATED)로 폴백 — 기존 자료(속성 없는 엣지) 호환.
	"neighbors": `MATCH (n)-[r]-(m) WHERE n.gid = $gid RETURN m.gid AS gid, m.name AS label, m.type AS type, m.confidenceTag AS confidenceTag, coalesce(r.edgeType, type(r)) AS edgeType ORDER BY m.name ASC, m.gid ASC LIMIT $limit`,
	"backlinks": `MATCH (m)-[r]->(n) WHERE n.gid = $gid RETURN m.gid AS gid, m.name AS label, m.type AS type, m.confidenceTag AS confidenceTag, coalesce(r.edgeType, type(r)) AS edgeType ORDER BY m.name ASC, m.gid ASC LIMIT $limit`,
	"links":     `MATCH (n)-[r]->(m) WHERE n.gid = $gid RETURN m.gid AS gid, m.name AS label, m.type AS type, m.confidenceTag AS confidenceTag, coalesce(r.edgeType, type(r)) AS edgeType ORDER BY m.name ASC, m.gid ASC LIMIT $limit`,
	// 지시 18-6: 유형 필터 있는 간선 뷰 (코드 심볼) — 지시 225: 속성으로 필터·읽기.
	"backlinks_typed": `MATCH (m)-[r]->(n) WHERE n.gid = $gid AND coalesce(r.edgeType, type(r)) = $type RETURN m.gid AS gid, m.name AS label, m.type AS type, m.confidenceTag AS confidenceTag, coalesce(r.edgeType, type(r)) AS edgeType ORDER BY m.name ASC, m.gid ASC LIMIT $limit`,
	"links_typed":     `MATCH (n)-[r]->(m) WHERE n.gid = $gid AND coalesce(r.edgeType, type(r)) = $type RETURN m.gid AS gid, m.name AS label, m.type AS type, m.confidenceTag AS confidenceTag, coalesce(r.edgeType, type(r)) AS edgeType ORDER BY m.name ASC, m.gid ASC LIMIT $limit`,
	"graph_stats":     `MATCH (n) WHERE n.external IS NULL RETURN count(n) AS nodeCount`,
	// 그래프 탐색기 (화면 08) — 노드 전체 목록. 화이트리스트 원칙 유지 (고정 쿼리).
	// 지시 118 D-104: 오프셋 지원 — 위키 재생성이 끝까지 따라 읽을 수 있게 한다.
	// SKIP $offset LIMIT $limit — 오프셋이 0이면 처음부터, limit만큼 읽는다.
	// 다른 호출자(reporthandler·graphhandler·migration_adapter)는 offset 0을 넘긴다.
	"all_nodes": `MATCH (n) WHERE n.external IS NULL AND ($confidence = 'all' OR n.confidenceTag <> 'AMBIGUOUS') RETURN n.gid AS gid, n.name AS label, n.type AS type, n.bucketId AS bucketId, n.confidenceTag AS confidenceTag, n.confidence AS confidence, n.source AS source, n.excerpt AS excerpt, n.createdAt AS createdAt ORDER BY n.gid ASC SKIP $offset LIMIT $limit`,
	// 지시 245 — 그래프 탐색 쪽 나눔의 전체 노드 수 (명세 §2.3, meta.totalNodes).
	// 조건은 all_nodes 와 동일하다 (외부 참조 제외, confidence 로 AMBIGUOUS 포함 여부).
	// GetStats는 confidence 조건이 없어 조건이 다르면 새 조회문을 둔다 원칙 (지시 245).
	"all_nodes_count": `MATCH (n) WHERE n.external IS NULL AND ($confidence = 'all' OR n.confidenceTag <> 'AMBIGUOUS') RETURN count(n) AS cnt`,
	// 지시 28: 태그 재계산용 — AMBIGUOUS 포함 전체 노드 속성 (gid·유형·신뢰도·source).
	"tag_nodes": `MATCH (n) WHERE n.external IS NULL RETURN n.gid AS gid, n.type AS type, n.confidenceTag AS confidenceTag, n.source AS source`,
}

// ViewNames는 허용된 뷰 이름 목록을 반환한다 (테스트·문서화용).
func ViewNames() []string {
	names := make([]string, 0, len(allowedViews))
	for name := range allowedViews {
		names = append(names, name)
	}
	return names
}

// ── 결과 타입 ─────────────────────────────────────────────────────────────

// NodeResult는 조회된 노드 한 건이다.
type NodeResult struct {
	GID           string  `json:"gid"`
	Label         string  `json:"label"`
	Type          string  `json:"type"`
	BucketID      string  `json:"bucketId,omitempty"`
	ConfidenceTag string  `json:"confidenceTag,omitempty"`
	Confidence    float64 `json:"confidence,omitempty"`
	Source        string  `json:"source,omitempty"`
	Excerpt       string  `json:"excerpt,omitempty"`
	// 지시 48 K1: 생성 시각 — 물리 병합 복사가 소스 속성을 빠짐없이 옮길 때 쓴다.
	CreatedAt string `json:"createdAt,omitempty"`
	EdgeType  string `json:"edgeType,omitempty"` // 간선 조회 시 간선 타입
	// 지시 37 D-27: 대상 버킷 아카이브·삭제로 대상을 못 찾으면 true (links 조회 전용).
	Dangling bool `json:"dangling,omitempty"`
}

// Stats는 스토어 통계를 담는다.
type Stats struct {
	NodeCount int64 `json:"nodeCount"`
	RelCount  int64 `json:"relCount"`
}

// QueryCount는 화이트리스트 카운트 뷰를 실행하고 첫 행의 첫 컬럼 카운트를 반환한다.
// 지시 19-2: 검색 제외 건수 집계에 쓴다 (뷰는 RETURN count(x) AS cnt 형태).
// 잠김(ErrStoreBusy)은 Query와 같은 이유로 짧게 재시도한다.
func (m *StoreManager) QueryCount(ctx context.Context, bucketID, viewName string, params map[string]any) (int64, error) {
	query, ok := allowedViews[viewName]
	if !ok {
		return 0, fmt.Errorf("graphstore: 허용되지 않은 뷰: %q (화이트리스트, 확정 T-1)", viewName)
	}

	var count int64
	err := retryOnBusy(ctx, func() error {
		got, err := m.countView(ctx, bucketID, query, params)
		count = got
		return err
	})
	if err != nil {
		return 0, err
	}
	return count, nil
}

// countView는 카운트 쿼리 한 번을 실행한다 (재시도 없음).
func (m *StoreManager) countView(ctx context.Context, bucketID, query string, params map[string]any) (int64, error) {
	storePath := m.StorePath(bucketID)
	// 지시 55 V4: 조회만 하려고 빈 파일을 만들지 않는다 (상세 주석은 statForRead).
	if err := m.statForRead(storePath); err != nil {
		return 0, err
	}
	args := []string{
		"query",
		"--database", storePath,
		"--mode", "json",
		"--max-rows", "0",
		"--timeout", m.timeout.String(),
	}
	for k, v := range params {
		args = append(args, "--param", fmt.Sprintf("%s=%s", k, formatParam(v)))
	}
	args = append(args, query)

	cmd := exec.CommandContext(ctx, "relate", args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		// 잠김을 ErrStoreBusy로 옮겨야 retryOnBusy가 인식한다.
		// 예전 코드는 잠김을 일반 오류로 감싸서 재시도가 불가능했다.
		if isLockError(stderr.String()) {
			return 0, ErrStoreBusy
		}
		return 0, fmt.Errorf("graphstore: 카운트 쿼리 실패: %w: %s", err, truncate(stderr.String(), 200))
	}

	var envelope struct {
		Data []struct {
			Cnt int64 `json:"cnt"`
		} `json:"data"`
	}
	if err := json.Unmarshal(stdout.Bytes(), &envelope); err != nil {
		return 0, fmt.Errorf("graphstore: 카운트 파싱 실패: %w", err)
	}
	if len(envelope.Data) == 0 {
		return 0, nil
	}
	return envelope.Data[0].Cnt, nil
}

// isLockError는 Relate의 잠김 거부 오류인지 본다.
// 세 패턴 중 하나면 잠김이다 (기존 판정식 — 다른 호출자와 같은 기준을 쓴다).
func isLockError(stderrText string) bool {
	return strings.Contains(stderrText, "locked") ||
		strings.Contains(stderrText, "conflict") ||
		strings.Contains(stderrText, "Exit code 5")
}

// ── 쿼리 실행 ─────────────────────────────────────────────────────────────

// QueryNodesForTagging은 태그 재계산용 노드 속성을 조회한다 (지시 28).
// AMBIGUOUS 포함 전체 노드의 gid·유형·신뢰도·source를 반환한다.
func (m *StoreManager) QueryNodesForTagging(ctx context.Context, bucketID string) ([]NodeResult, error) {
	return m.Query(ctx, bucketID, "tag_nodes", nil)
}

// Query는 화이트리스트 뷰 쿼리를 실행한다.
// 뷰 이름이 화이트리스트에 없으면 오류를 반환한다 (확정 T-1).
// 잠김(ErrStoreBusy)은 짧게 재시도한다 — 비동기 트리거가 스토어를 쓰는
// 짧은 창에 읽기가 들어와 '조회 실패 = 결과 없음'으로 보이는 것을 막는다.
func (m *StoreManager) Query(ctx context.Context, bucketID, viewName string, params map[string]any) ([]NodeResult, error) {
	// 지시 37: 테스트용 실패 주입 — 훅이 있으면 그 결과를 쓴다.
	// 지시 103 D-89: 매개변수까지 받는 훅이 있으면 그 훅이 우선한다.
	if m.queryHookWithParams != nil {
		return m.queryHookWithParams(bucketID, viewName, params)
	}
	if m.queryHook != nil {
		return m.queryHook(bucketID, viewName)
	}

	var items []NodeResult
	err := retryOnBusy(ctx, func() error {
		got, err := m.queryView(ctx, bucketID, viewName, params)
		items = got
		return err
	})
	if err != nil {
		return nil, err
	}
	return items, nil
}

// queryView는 뷰 쿼리 한 번을 실행한다 (재시도 없음 — retryOnBusy가 감싼다).
func (m *StoreManager) queryView(ctx context.Context, bucketID, viewName string, params map[string]any) ([]NodeResult, error) {
	query, ok := allowedViews[viewName]
	if !ok {
		return nil, fmt.Errorf("graphstore: 허용되지 않은 뷰: %q (화이트리스트, 확정 T-1)", viewName)
	}

	storePath := m.StorePath(bucketID)
	// 지시 55 V4: 조회만 하려고 빈 파일을 만들지 않는다 (상세 주석은 statForRead).
	if err := m.statForRead(storePath); err != nil {
		return nil, err
	}

	// Relate CLI 인자 구성
	args := []string{
		"query",
		"--database", storePath,
		"--mode", "json",
		"--max-rows", "0",
		"--timeout", m.timeout.String(),
	}

	// 파라미터를 --param K=V로 전달 (문자열 보간 금지 — Relate 에이전트 규칙 5)
	for k, v := range params {
		args = append(args, "--param", fmt.Sprintf("%s=%s", k, formatParam(v)))
	}
	args = append(args, query)

	cmd := exec.CommandContext(ctx, "relate", args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		errStr := stderr.String()
		if strings.Contains(errStr, "locked") || strings.Contains(errStr, "conflict") || strings.Contains(errStr, "Exit code 5") {
			return nil, ErrStoreBusy
		}
		if strings.Contains(errStr, "not found") || strings.Contains(errStr, "no such file") {
			return nil, fmt.Errorf("graphstore: 스토어를 찾을 수 없음: %s", storePath)
		}
		return nil, fmt.Errorf("graphstore: 쿼리 실패: %w: %s", err, truncate(errStr, 200))
	}

	return parseResults(stdout.String())
}

// GetStats는 스토어 통계를 반환한다.
// graphStatsRow는 통계 쿼리의 집계 행이다.
type graphStatsRow struct {
	NodeCount int64 `json:"nodeCount"`
	RelCount  int64 `json:"relCount"`
}

// GetStats는 스토어 통계를 반환한다.
// 지시 37 D-27: 외부 참조 노드는 통계에서 제외한다 (노드 수 기준).
func (m *StoreManager) GetStats(ctx context.Context, bucketID string) (*Stats, error) {
	stats := &Stats{}

	nodeResults, err := m.queryRaw(ctx, bucketID, `MATCH (n) WHERE n.external IS NULL RETURN count(n) AS nodeCount`)
	if err != nil {
		return nil, err
	}
	if len(nodeResults) > 0 {
		stats.NodeCount = nodeResults[0].NodeCount
	}

	relResults, err := m.queryRaw(ctx, bucketID, `MATCH ()-[r]->() RETURN count(r) AS relCount`)
	if err != nil {
		return nil, err
	}
	if len(relResults) > 0 {
		stats.RelCount = relResults[0].RelCount
	}

	return stats, nil
}

// queryRaw는 내부 전용 원시 쿼리를 실행한다 — 외부 노출 없음 (화이트리스트 원칙 T-1).
// 호출자는 이 파일 내의 고정 쿼리만 사용할 수 있다.
// 잠김(ErrStoreBusy)은 짧게 재시도한다 — 통계 조회가 비동기 트리거와 겹쳐
// available=false로 보이는 것을 막는다 (결함 6과 같은 뿌리).
func (m *StoreManager) queryRaw(ctx context.Context, bucketID, query string) ([]graphStatsRow, error) {
	var rows []graphStatsRow
	err := retryOnBusy(ctx, func() error {
		got, err := m.queryRawOnce(ctx, bucketID, query)
		rows = got
		return err
	})
	if err != nil {
		return nil, err
	}
	return rows, nil
}

// queryRawOnce는 집계 쿼리 한 번을 실행한다 (재시도 없음).
func (m *StoreManager) queryRawOnce(ctx context.Context, bucketID, query string) ([]graphStatsRow, error) {
	storePath := m.StorePath(bucketID)
	// 지시 55 V4: 조회만 하려고 빈 파일을 만들지 않는다 (상세 주석은 statForRead).
	if err := m.statForRead(storePath); err != nil {
		return nil, err
	}

	args := []string{
		"query",
		"--database", storePath,
		"--mode", "json",
		"--max-rows", "0",
		"--timeout", m.timeout.String(),
		query,
	}

	cmd := exec.CommandContext(ctx, "relate", args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		// 잠김을 ErrStoreBusy로 옮겨야 재시도가 작동한다.
		// 예전 코드는 잠김을 일반 오류로 감싸 '통계 조회 실패'로만 남겼다.
		if isLockError(stderr.String()) {
			return nil, ErrStoreBusy
		}
		return nil, fmt.Errorf("graphstore: 집계 쿼리 실패: %w", err)
	}

	var envelope struct {
		Data []graphStatsRow `json:"data"`
	}
	if err := json.Unmarshal(stdout.Bytes(), &envelope); err != nil {
		return nil, fmt.Errorf("graphstore: 집계 결과 파싱 실패: %w", err)
	}
	return envelope.Data, nil
}

// ── 내부 헬퍼 ─────────────────────────────────────────────────────────────

// formatParam은 파라미터 값을 Relate CLI 형식으로 변환한다.
func formatParam(v any) string {
	switch val := v.(type) {
	case string:
		return val
	case int:
		return strconv.Itoa(val)
	case int64:
		return strconv.FormatInt(val, 10)
	case float64:
		return strconv.FormatFloat(val, 'f', -1, 64)
	case bool:
		if val {
			return "true"
		}
		return "false"
	default:
		return fmt.Sprintf("%v", val)
	}
}

// parseResults는 Relate --json 출력을 파싱한다.
// 형식: {"data":[{...},...],"timings":{...},...} — data 배열이 실제 결과.
func parseResults(output string) ([]NodeResult, error) {
	trimmed := strings.TrimSpace(output)
	if trimmed == "" || trimmed == "null" {
		return nil, nil
	}

	// 표준 형식: {"data": [...], "timings": {...}}
	var envelope struct {
		Data []NodeResult `json:"data"`
	}
	if err := json.Unmarshal([]byte(trimmed), &envelope); err == nil {
		if len(envelope.Data) == 0 {
			return nil, nil
		}
		return envelope.Data, nil
	}

	// 직접 배열 형식 (이전 버전 호환)
	var results []NodeResult
	arrErr := json.Unmarshal([]byte(trimmed), &results)
	if arrErr == nil {
		return results, nil
	}

	return nil, fmt.Errorf("graphstore: 결과 파싱 실패: %w (출력: %s)", arrErr, truncate(trimmed, 100))
}

// truncate는 문자열을 최대 길이로 자른다.
func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max] + "..."
}
