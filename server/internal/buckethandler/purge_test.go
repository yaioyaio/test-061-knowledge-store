// 지시 51 D-40 테스트 — 버킷 완전 삭제 확인 절차 (한계 L8 해소).
// 규격: API 명세 §4.2 — 2단계 확인(conftoken 재사용, 새 엔드포인트 없음).
//
// 확인 항목: 토큰 없는 1차(422+미리보기) / 실행(204) / 이름·토큰 불일치 / 재사용 /
// 만료 / 활성 409 / 마이그레이션 중 409 / 파일 이동 실패 시 DB 불변 /
// purged 제외(목록) / 파일 삭제 호출 없음.
//
// 파일은 임시 폴더만 쓴다 — 실제 작업 폴더의 스토어·노트 파일은 건드리지 않는다.
// 테스트가 만든 행만 정리한다(t.Cleanup) — 개발 DB의 기존 버킷에는 purge 를 실행하지 않는다.

package buckethandler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"

	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// fakeGraphStats는 그래프 통계 스텁이다 — 미리보기의 노드·링크 수 확인용.
type fakeGraphStats struct {
	nodes int64
	rels  int64
	fail  bool
}

func (f fakeGraphStats) GetStats(ctx context.Context, bucketID string) (*graphstore.Stats, error) {
	if f.fail {
		return nil, errors.New("스토어 조회 실패")
	}
	return &graphstore.Stats{NodeCount: f.nodes, RelCount: f.rels}, nil
}

// purgeFixture는 임시 스토어 폴더 + 아카이브된 테스트 버킷을 만든다.
type purgeFixture struct {
	handler  *Handler
	pool     *pgxpool.Pool
	bucketID string
	name     string
	storeDir string
	linksDir string
	// storeFile은 스토어 파일 경로, linkFile은 링크 기록 파일 경로.
	storeFile string
	linkFile  string
	// noteFile은 마크다운 노트 원본 — purge 로 손대면 안 된다 (R-BKT-2).
	noteFile string
}

// newPurgeFixture는 임시 폴더와 아카이브 버킷을 준비한다.
// 지시 51: 실제 작업 폴더의 스토어·노트 파일은 쓰지 않는다 — t.TempDir 만 쓴다.
func newPurgeFixture(t *testing.T, state string) *purgeFixture {
	t.Helper()

	h, pool := setup(t)

	var wsID string
	if err := pool.QueryRow(context.Background(),
		"SELECT id FROM workspace LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음: %v", err)
	}

	bktID := "bkt-" + ulid.New()
	// 이름은 버킷 ID 전체를 쓴다 — bktID[4:12]는 ULID의 하위 4바이트(밀리초
	// 타임스탬프)라 같은 밀리초에 만든 버킷들이 이름이 전부 같아져
	// bucket_name_active 제약에 충돌한다 (전체 ID는 무작위 80비트를 포함).
	name := fmt.Sprintf("완전삭제테스트-%s", bktID)

	// 행은 항상 'archived'로 넣고, 활성 시나리오는 테스트가 직접 active 로 바꾼다.
	// (DB 제약: archived 인 행은 archived_at 을 가져야 한다.)
	archivedAt := "now()"
	if state == "active" {
		archivedAt = "NULL"
	}
	if _, err := pool.Exec(context.Background(),
		fmt.Sprintf(`INSERT INTO bucket (id, workspace_id, name, sort_order, state, archived_at)
		 VALUES ($1, $2, $3, 997, %s, %s)`,
			quoteState(state), archivedAt),
		bktID, wsID, name); err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		// 파생 행 정리 — 마이그레이션이 소스·대상이었던 행을 먼저 지운다.
		// 조건은 배열 겹침(@>)이 아니라 포함(= ANY)으로 판정한다 — 배열 연산자
		// 우선순위 문제로 DELETE 0건이 나는 일이 없다.
		_, _ = pool.Exec(context.Background(),
			`DELETE FROM migration WHERE $1::text = ANY(source_bucket_ids)
			   OR target_bucket_id = $1`, bktID)
		_, _ = pool.Exec(context.Background(),
			"DELETE FROM review_item WHERE bucket_id = $1", bktID)
		_, _ = pool.Exec(context.Background(),
			"DELETE FROM bucket_store WHERE bucket_id = $1", bktID)
		_, _ = pool.Exec(context.Background(),
			"DELETE FROM bucket WHERE id = $1", bktID)
	})

	// 임시 스토어·링크·노트 폴더.
	storeDir := t.TempDir()
	linksDir := t.TempDir()
	noteDir := t.TempDir()

	storeFile := filepath.Join(storeDir, bktID+".rl")
	linkFile := filepath.Join(linksDir, bktID+".md")
	noteFile := filepath.Join(noteDir, bktID, "note.md")

	if err := os.WriteFile(storeFile, []byte("STORE-BYTES"), 0o644); err != nil {
		t.Fatalf("스토어 파일 준비 실패: %v", err)
	}
	if err := os.WriteFile(linkFile, []byte("LINK-BYTES"), 0o644); err != nil {
		t.Fatalf("링크 기록 파일 준비 실패: %v", err)
	}
	if err := os.MkdirAll(filepath.Dir(noteFile), 0o755); err != nil {
		t.Fatalf("노트 폴더 준비 실패: %v", err)
	}
	if err := os.WriteFile(noteFile, []byte("# 노트 원본\n본문"), 0o644); err != nil {
		t.Fatalf("노트 파일 준비 실패: %v", err)
	}

	h.StoreDir = storeDir
	h.LinksDir = linksDir
	h.graphStores = fakeGraphStats{nodes: 7, rels: 3}

	return &purgeFixture{
		handler:   h,
		pool:      pool,
		bucketID:  bktID,
		name:      name,
		storeDir:  storeDir,
		linksDir:  linksDir,
		storeFile: storeFile,
		linkFile:  linkFile,
		noteFile:  noteFile,
	}
}

// purgePreviewResponse는 1차 응답의 미리보기 멤버다 (지시 51 본문 규격).
type purgePreviewResponse struct {
	BucketName     string `json:"bucketName"`
	NodeCount      int    `json:"nodeCount"`
	LinkCount      int    `json:"linkCount"`
	NotesPreserved bool   `json:"notesPreserved"`
	Warning        string `json:"warning"`
}

// quoteState는 열거형 리터럴을 SQL 로 옮긴다 (테스트는 리터럴만 쓴다).
func quoteState(state string) string {
	return "'" + state + "'"
}

// purgeCall은 DELETE /buckets/{id}/purge 를 부른다.
func (f *purgeFixture) purgeCall(t *testing.T, body string) *httptest.ResponseRecorder {
	t.Helper()
	return do(t, f.handler, "DELETE", "/buckets/"+f.bucketID+"/purge",
		"bucketId", f.bucketID, body)
}

// stateOf는 버킷의 현재 상태를 DB 에서 읽는다.
func (f *purgeFixture) stateOf(t *testing.T) string {
	t.Helper()
	var state string
	if err := f.pool.QueryRow(context.Background(),
		"SELECT state::text FROM bucket WHERE id = $1", f.bucketID).Scan(&state); err != nil {
		t.Fatalf("상태 조회 실패: %v", err)
	}
	return state
}

// purgedAtOf는 purged_at 값을 읽는다 (없으면 false).
func (f *purgeFixture) purgedAtOf(t *testing.T) (time.Time, bool) {
	t.Helper()
	var ts *time.Time
	if err := f.pool.QueryRow(context.Background(),
		"SELECT purged_at FROM bucket WHERE id = $1", f.bucketID).Scan(&ts); err != nil {
		t.Fatalf("purged_at 조회 실패: %v", err)
	}
	if ts == nil {
		return time.Time{}, false
	}
	return *ts, true
}

// TestPurgeFirstStepReturns422WithPreview는 토큰 없이 1차를 부르면
// 422 + confirmToken + expiresAt + 미리보기가 오고 DB 가 바뀌지 않는지 확인한다.
func TestPurgeFirstStepReturns422WithPreview(t *testing.T) {
	f := newPurgeFixture(t, "archived")

	// 본문 없이 1차 — 지시 51: "confirmToken 없이 부르면".
	rec := f.purgeCall(t, "")
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}

	// 지시 51: 확장 멤버는 최상위에 붙는다 (problem.Problem 의 RFC 9457 직렬화).
	var p struct {
		Type         string               `json:"type"`
		Detail       string               `json:"detail"`
		ConfirmToken string               `json:"confirmToken"`
		ExpiresAt    string               `json:"expiresAt"`
		Preview      purgePreviewResponse `json:"preview"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatalf("본문 파싱 실패: %v (본문: %s)", err, rec.Body.String())
	}

	if len(p.ConfirmToken) != 64 {
		t.Errorf("토큰 길이 = %d, 기대 64 (32바이트 hex)", len(p.ConfirmToken))
	}
	if _, err := time.Parse(time.RFC3339, p.ExpiresAt); err != nil {
		t.Errorf("expiresAt 파싱 실패: %v (%q)", err, p.ExpiresAt)
	}
	if p.Preview.BucketName != f.name {
		t.Errorf("미리보기 버킷 이름 = %q, 기대 %q", p.Preview.BucketName, f.name)
	}
	if p.Preview.NodeCount != 7 || p.Preview.LinkCount != 3 {
		t.Errorf("미리보기 노드·링크 = %d·%d, 기대 7·3",
			p.Preview.NodeCount, p.Preview.LinkCount)
	}
	if !p.Preview.NotesPreserved {
		t.Error("미리보기 notesPreserved = false, 기대 true (R-BKT-2 원본 보존)")
	}
	if p.Preview.Warning == "" {
		t.Error("미리보기 경고 문구가 비어 있다")
	}

	// 지시 123 D-109 결정 3: 이 422 는 코드가 unprocessable 로 바뀌었지만
	// 오류 본문의 추가 칸(confirmToken·expiresAt·preview)은 그대로여야 한다.
	// 상태 코드는 422 그대로다.
	if !strings.HasSuffix(p.Type, "/unprocessable") {
		t.Errorf("problem type = %s, unprocessable 기대 (결정 3)", p.Type)
	}

	// 지시 51 본문 규격: expiresAt 은 5분 뒤.
	if exp, err := time.Parse(time.RFC3339, p.ExpiresAt); err == nil {
		if d := time.Until(exp); d < 4*time.Minute || d > 5*time.Minute {
			t.Errorf("토큰 만료까지 = %v, 기대 4~5분", d)
		}
	}

	// 아무것도 바뀌지 않았다 — 상태·파일 모두 그대로.
	if got := f.stateOf(t); got != "archived" {
		t.Errorf("상태 = %s, 기대 archived (1차는 아무것도 바꾸지 않는다)", got)
	}
	if _, err := os.Stat(f.storeFile); err != nil {
		t.Errorf("1차 뒤 스토어 파일가 없다: %v", err)
	}
}

// TestPurgeExecutesWithTokenAndName은 올바른 토큰+이름으로 실행하면
// 204 + state purged + 파일이 보관 폴더로 옮겨지는지 확인한다.
func TestPurgeExecutesWithTokenAndName(t *testing.T) {
	f := newPurgeFixture(t, "archived")

	tok := f.firstToken(t)
	rec := f.purgeCall(t, fmt.Sprintf(
		`{"confirmToken":%q,"bucketName":%q}`, tok, f.name))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204 (본문: %s)", rec.Code, rec.Body.String())
	}

	if got := f.stateOf(t); got != "purged" {
		t.Errorf("상태 = %s, 기대 purged", got)
	}
	if ts, ok := f.purgedAtOf(t); !ok {
		t.Error("purged_at 이 비어 있다 — 기대 now()")
	} else if time.Since(ts) > time.Minute {
		t.Errorf("purged_at 이 오래됐다: %v", ts)
	}

	// 스토어 파일 — 원위치에 없고 보관 폴더에 있다.
	if _, err := os.Stat(f.storeFile); !os.IsNotExist(err) {
		t.Errorf("원위치 스토어 파일이 남아 있다 (상태 %v) — 보관 폴더로 옮겨야 한다", err)
	}
	archivedStore := f.findArchived(t, bktFile(f.bucketID, ".rl"))
	if archivedStore == "" {
		t.Fatal("보관 폴더에 스토어 파일이 없다")
	}
	if data, err := os.ReadFile(archivedStore); err != nil || string(data) != "STORE-BYTES" {
		t.Errorf("보관된 스토어 내용 = %q, 읽기 오류 %v — 원본 그대로여야 한다", data, err)
	}

	// 링크 기록 파일도 같이 옮겨진다.
	if _, err := os.Stat(f.linkFile); !os.IsNotExist(err) {
		t.Errorf("원위치 링크 기록이 남아 있다 (상태 %v)", err)
	}
	if f.findArchived(t, bktFile(f.bucketID, ".md")) == "" {
		t.Error("보관 폴더에 링크 기록 파일이 없다")
	}

	// 마크다운 노트 원본은 손대지 않는다 (R-BKT-2).
	data, err := os.ReadFile(f.noteFile)
	if err != nil {
		t.Errorf("노트 파일 읽기 실패: %v", err)
	} else if string(data) != "# 노트 원본\n본문" {
		t.Errorf("노트 원본이 바뀌었다: %q", data)
	}
}

// TestPurgeNameMismatch422는 버킷 이름이 다르면 422이고 아무것도 바꾸지 않는지 확인한다.
func TestPurgeNameMismatch422(t *testing.T) {
	f := newPurgeFixture(t, "archived")

	tok := f.firstToken(t)
	rec := f.purgeCall(t, fmt.Sprintf(
		`{"confirmToken":%q,"bucketName":"틀린이름"}`, tok))
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}

	if got := f.stateOf(t); got != "archived" {
		t.Errorf("상태 = %s, 기대 archived (이름 불일치는 바꾸지 않는다)", got)
	}
	if _, err := os.Stat(f.storeFile); err != nil {
		t.Errorf("스토어 파일이 없다: %v — 이름 불일치면 옮기면 안 된다", err)
	}
}

// TestPurgeTokenOfOtherBucket422는 다른 버킷의 토큰이 거부되는지 확인한다.
// 지시 51: 토큰은 버킷 ID 에 묶인다.
func TestPurgeTokenOfOtherBucket422(t *testing.T) {
	f := newPurgeFixture(t, "archived")
	other := newPurgeFixture(t, "archived")

	tok := other.firstToken(t) // 다른 버킷에서 발급
	rec := f.purgeCall(t, fmt.Sprintf(
		`{"confirmToken":%q,"bucketName":%q}`, tok, f.name))
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}
	if got := f.stateOf(t); got != "archived" {
		t.Errorf("상태 = %s, 기대 archived", got)
	}
	if _, err := os.Stat(f.storeFile); err != nil {
		t.Errorf("스토어 파일이 없다: %v", err)
	}
}

// TestPurgeTokenReuse422는 토큰 재사용이 거부되는지 확인한다 (1회용).
func TestPurgeTokenReuse422(t *testing.T) {
	f := newPurgeFixture(t, "archived")

	tok := f.firstToken(t)
	body := fmt.Sprintf(`{"confirmToken":%q,"bucketName":%q}`, tok, f.name)

	if rec := f.purgeCall(t, body); rec.Code != http.StatusNoContent {
		t.Fatalf("첫 실행 상태 = %d, 기대 204", rec.Code)
	}

	// 같은 토큰 재사용 — 아카이브된 다른 버킷으로 돌려도 거부돼야 한다.
	second := newPurgeFixture(t, "archived")
	rec := second.purgeCall(t, body)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("재사용 상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}
	if got := second.stateOf(t); got != "archived" {
		t.Errorf("재사용 대상 상태 = %s, 기대 archived", got)
	}
}

// TestPurgeTokenExpired422는 만료된 토큰이 거부되는지 확인한다.
func TestPurgeTokenExpired422(t *testing.T) {
	f := newPurgeFixture(t, "archived")

	// 발급 시점과 대조 시점을 같은 기준 시각에서 뺀다 — 매 호출 time.Now() 를 쓰면
	// 기준이 흔들려 만료 판정 검증이 성립하지 않는다.
	base := time.Now()
	f.handler.PurgeTokens.SetNow(func() time.Time { return base })

	tok := f.firstToken(t)

	// 기준 시각 +6분 — conftoken ttl(5분)을 넘긴다.
	f.handler.PurgeTokens.SetNow(func() time.Time {
		return base.Add(6 * time.Minute)
	})

	rec := f.purgeCall(t, fmt.Sprintf(
		`{"confirmToken":%q,"bucketName":%q}`, tok, f.name))
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}
	if got := f.stateOf(t); got != "archived" {
		t.Errorf("상태 = %s, 기대 archived (만료는 바꾸지 않는다)", got)
	}
	if _, err := os.Stat(f.storeFile); err != nil {
		t.Errorf("스토어 파일이 없다: %v", err)
	}
}

// TestPurgeActiveBucket409는 활성 버킷이 409인지 확인한다 — 먼저 아카이브해야 한다.
func TestPurgeActiveBucket409(t *testing.T) {
	f := newPurgeFixture(t, "active")

	rec := f.purgeCall(t, "")
	if rec.Code != http.StatusConflict {
		t.Fatalf("상태 = %d, 기대 409 (본문: %s)", rec.Code, rec.Body.String())
	}
	if got := f.stateOf(t); got != "active" {
		t.Errorf("상태 = %s, 기대 active", got)
	}
	if _, err := os.Stat(f.storeFile); err != nil {
		t.Errorf("스토어 파일이 없다: %v", err)
	}
}

// TestPurgeMigrationRunning409는 마이그레이션 실행 중이 409인지 확인한다.
func TestPurgeMigrationRunning409(t *testing.T) {
	f := newPurgeFixture(t, "archived")

	// 대상 버킷을 마이그레이션의 소스로 묶고 실행 중으로 표시한다.
	_, err := f.pool.Exec(context.Background(),
		`INSERT INTO migration (id, direction, state, source_bucket_ids, target_bucket_id)
		 VALUES ($1, 'logical_to_physical', 'running', $2, NULL)`,
		"mig-"+ulid.New(), []string{f.bucketID})
	if err != nil {
		// snapshot 제약이 있으면 다른 방향으로 넣는다.
		_, err = f.pool.Exec(context.Background(),
			`INSERT INTO migration (id, direction, state, source_bucket_ids)
			 VALUES ($1, 'physical_to_logical', 'running', $2)`,
			"mig-"+ulid.New(), []string{f.bucketID})
		if err != nil {
			t.Fatalf("마이그레이션 행 준비 실패: %v", err)
		}
	}

	rec := f.purgeCall(t, "")
	if rec.Code != http.StatusConflict {
		t.Fatalf("상태 = %d, 기대 409 (본문: %s)", rec.Code, rec.Body.String())
	}
	if got := f.stateOf(t); got != "archived" {
		t.Errorf("상태 = %s, 기대 archived", got)
	}
	if _, err := os.Stat(f.storeFile); err != nil {
		t.Errorf("스토어 파일이 없다: %v", err)
	}
}

// TestPurgeFileMoveFailureKeepsDB는 파일 이동 실패를 주입하면 DB 가 바뀌지 않는지 확인한다.
// 지시 51: 파일 이동 → DB 갱신 순서, 이동 실패하면 DB 변경도 하지 않는다.
func TestPurgeFileMoveFailureKeepsDB(t *testing.T) {
	f := newPurgeFixture(t, "archived")

	tok := f.firstToken(t)

	// 모든 이동 실패 주입.
	f.handler.moveFn = func(src, dst string) error {
		return fmt.Errorf("이동 실패 주입")
	}

	rec := f.purgeCall(t, fmt.Sprintf(
		`{"confirmToken":%q,"bucketName":%q}`, tok, f.name))
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("상태 = %d, 기대 500 (본문: %s)", rec.Code, rec.Body.String())
	}

	// DB 불변.
	if got := f.stateOf(t); got != "archived" {
		t.Errorf("상태 = %s, 기대 archived — 파일 이동 실패면 DB 도 바꾸면 안 된다", got)
	}
	// 파일도 원위치.
	if _, err := os.Stat(f.storeFile); err != nil {
		t.Errorf("스토어 파일이 원위치에 없다: %v", err)
	}
}

// TestPurgedBucketExcludedFromList는 purged 버킷이 목록에서 빠지는지 확인한다.
func TestPurgedBucketExcludedFromList(t *testing.T) {
	f := newPurgeFixture(t, "archived")

	tok := f.firstToken(t)
	if rec := f.purgeCall(t, fmt.Sprintf(
		`{"confirmToken":%q,"bucketName":%q}`, tok, f.name)); rec.Code != http.StatusNoContent {
		t.Fatalf("실행 상태 = %d, 기대 204", rec.Code)
	}

	// 목록 조회 — purged 버킷이 있으면 안 된다.
	rec := do(t, f.handler, "GET", "/buckets", "", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("목록 상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Items []struct {
			ID string `json:"id"`
		} `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	for _, item := range resp.Items {
		if item.ID == f.bucketID {
			t.Errorf("목록에 purged 버킷 %s 이 남아 있다", f.bucketID)
		}
	}
}

// bktFile은 버킷의 파일 이름을 만든다.
func bktFile(bucketID, ext string) string {
	return bucketID + ext
}

// firstToken은 1차를 호출해 토큰만 뽑는다.
func (f *purgeFixture) firstToken(t *testing.T) string {
	t.Helper()
	rec := f.purgeCall(t, "")
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("1차 상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}
	var p struct {
		ConfirmToken string `json:"confirmToken"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatalf("본문 파싱 실패: %v (본문: %s)", err, rec.Body.String())
	}
	if p.ConfirmToken == "" {
		t.Fatalf("1차 응답에 토큰이 없다 (본문: %s)", rec.Body.String())
	}
	return p.ConfirmToken
}

// findArchived는 보관 폴더에서 파일 이름을 재귀 검색한다.
func (f *purgeFixture) findArchived(t *testing.T, name string) string {
	t.Helper()
	root := filepath.Join(f.storeDir, "purged")
	var found string
	_ = filepath.Walk(root, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return nil
		}
		if !info.IsDir() && info.Name() == name && found == "" {
			found = path
		}
		return nil
	})
	return found
}

// TestPurgeRemovesBucketStoreRow는 지시 431 (가) 시험이다 — 완전 삭제 뒤 그
// 버킷의 bucket_store 행이 0건이어야 한다 (행이 남으면 스토어 화면·상태 줄에
// 없는 버킷의 스토어가 세어진다 — 조사 402 D4 (가)).
func TestPurgeRemovesBucketStoreRow(t *testing.T) {
	f := newPurgeFixture(t, "archived")

	// 이 버킷의 스토어 행을 넣는다 (정리 t.Cleanup 이 이미 bucket_store 를 지운다).
	storePath := filepath.Join(f.storeDir, f.bucketID+".rl")
	if _, err := f.pool.Exec(context.Background(),
		`INSERT INTO bucket_store (bucket_id, store_path, state) VALUES ($1, $2, 'stopped')`,
		f.bucketID, storePath); err != nil {
		t.Fatalf("스토어 행 준비 실패: %v", err)
	}

	tok := f.firstToken(t)
	rec := f.purgeCall(t, fmt.Sprintf(
		`{"confirmToken":%q,"bucketName":%q}`, tok, f.name))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204 (본문: %s)", rec.Code, rec.Body.String())
	}

	var count int
	if err := f.pool.QueryRow(context.Background(),
		"SELECT count(*) FROM bucket_store WHERE bucket_id = $1", f.bucketID).Scan(&count); err != nil {
		t.Fatalf("스토어 행 개수 조회 실패: %v", err)
	}
	if count != 0 {
		t.Errorf("완전 삭제 뒤 bucket_store 행 = %d건, 기대 0건", count)
	}
}
