// ntfhandler 통합 테스트 — 로컬 PG 5433 + httptest.
// 기대값은 API 명세 §4.9 기준: 알림 목록·읽음 처리·전체 읽음·재구축·정리.

package ntfhandler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/go-chi/chi/v5"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/ntfstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/testdb"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

const testDatabaseURL = "postgres://yaio@127.0.0.1:5433/knowledge_studio"

func setup(t *testing.T) (*Handler, *pgxpool.Pool) {
	t.Helper()

	pool, err := testdb.NewIsolatedE(t)
	if err != nil {
		// DB가 없거나 스키마를 만들 수 없으면 건너뛴다 — 기존과 같은 환경 조건.
		t.Skipf("격리 스키마를 만들 수 없음 (스킵): %v", err)
	}
	testdb.SeedWorkspaceT(t, pool)

	h := New(ntfstore.New(pool), logging.New())
	return h, pool
}

func do(t *testing.T, h *Handler, method, path, paramKey, paramValue string) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequest(method, path, nil)
	rec := httptest.NewRecorder()

	rctx := chi.NewRouteContext()
	if paramKey != "" {
		rctx.URLParams.Add(paramKey, paramValue)
	}
	req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))

	handled := true
	switch {
	case method == "GET" && path == "/notifications":
		h.List(rec, req)
	case method == "GET" && path == "/notifications/unread-count":
		h.UnreadCount(rec, req)
	case method == "POST" && strings.Contains(path, "/read"):
		h.MarkRead(rec, req)
	case method == "POST" && path == "/notifications/read-all":
		h.MarkAllRead(rec, req)
	case method == "POST" && path == "/notifications/rebuild":
		h.Rebuild(rec, req)
	case method == "DELETE" && path == "/notifications/purge":
		h.Purge(rec, req)
	default:
		handled = false
	}
	if !handled {
		t.Fatalf("테스트 라우팅 실패: %s %s", method, path)
	}
	return rec
}

// TestListOK는 알림 목록이 구조화된 응답을 반환하는지 확인한다.
func TestListOK(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "GET", "/notifications", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Items []map[string]any `json:"items"`
		Count int              `json:"count"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Count != len(resp.Items) {
		t.Errorf("count = %d, items 길이 = %d — 불일치", resp.Count, len(resp.Items))
	}
}

// TestUnreadCountOK는 미읽음 수가 반환되는지 확인한다.
func TestUnreadCountOK(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "GET", "/notifications/unread-count", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Count int `json:"count"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Count < 0 {
		t.Errorf("미읽음 수 = %d, 음수일 수 없음", resp.Count)
	}
}

// TestMarkReadOK는 읽음 처리가 204인지 확인한다.
func TestMarkReadOK(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	// 테스트 알림 생성
	eventKey := "ntfh_read_" + t.Name()
	body := "본문"
	ntfID := "ntf-" + ulid.New()
	_, err := pool.Exec(ctx,
		`INSERT INTO notification (id, event_key, level, title, body)
		 VALUES ($1, $2, 'info', $3, $4)`,
		ntfID, eventKey, "읽음 테스트", body)
	if err != nil {
		t.Fatalf("알림 생성 실패: %v", err)
	}
	var id string
	err = pool.QueryRow(ctx, "SELECT id FROM notification WHERE event_key = $1", eventKey).Scan(&id)
	if err != nil {
		t.Fatalf("ID 조회 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			"DELETE FROM notification WHERE event_key = $1", eventKey)
	})

	rec := do(t, h, "POST", "/notifications/"+id+"/read", "id", id)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204", rec.Code)
	}
}

// TestMarkReadNotFound는 없는 알림 읽음 처리가 204인지 확인한다 (멱등).
func TestMarkReadNotFound(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "POST", "/notifications/ntf-NOTFOUND0000000000000/read", "id", "ntf-NOTFOUND0000000000000")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("상태 = %d, 기대 204 (멱등)", rec.Code)
	}
}

// TestPurgeOK는 정리 엔드포인트가 200인지 확인한다.
func TestPurgeOK(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "DELETE", "/notifications/purge", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Purged int `json:"purged"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Purged < 0 {
		t.Errorf("정리 수 = %d, 음수일 수 없음", resp.Purged)
	}
}

// T20-4: 알림 응답에 severity 키가 있고 level 키가 없는지 확인 (지시 20-4).
func TestNotificationSeverityField(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	// 테스트 알림 생성
	var wsID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음 (스킵): %v", err)
	}

	ntfID := "ntf-T20SEVTEST0000000000000000"
	pool.Exec(ctx, "DELETE FROM notification WHERE id = $1", ntfID)
	if _, err := pool.Exec(ctx,
		`INSERT INTO notification (id, event_key, level, title, body, created_at)
		 VALUES ($1, 'test-t20', 'info', 'T20 테스트', '본문', NOW())`,
		ntfID); err != nil {
		t.Fatalf("알림 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), "DELETE FROM notification WHERE id = $1", ntfID)
	})

	// 목록 조회
	rec := do(t, h, "GET", "/notifications", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}

	// 응답 파싱
	var resp struct {
		Items []map[string]any `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}

	// T20 생성된 알림 찾기
	var found bool
	for _, item := range resp.Items {
		if item["id"] == ntfID {
			found = true
			// severity 키가 있어야 함
			if _, ok := item["severity"]; !ok {
				t.Error("응답에 severity 키가 없음")
			}
			// level 키가 있으면 안 됨
			if _, ok := item["level"]; ok {
				t.Error("응답에 level 키가 있음 — 제거됨에도 남아있음")
			}
			break
		}
	}
	if !found {
		t.Errorf("생성한 알림 %s이 목록에 없음", ntfID)
	}
}

// 지시 31 테스트 — 알림 재구축은 더 이상 501이 아니다.
// 실제 재구축 동작 검증은 ntfstore의 TestRebuildNotifications*가 담당한다.
// 여기서는 핸들러가 200과 스캔·생성·스킵 요약을 반환하는지 확인한다.
func TestNotificationRebuildNotImplemented(t *testing.T) {
	h, _ := setup(t)

	rec := do(t, h, "POST", "/notifications/rebuild", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("재구축 상태 = %d, 기대 200 (지시 31로 실제 구현)", rec.Code)
	}

	var resp struct {
		Scanned int `json:"scanned"`
		Created int `json:"created"`
		Skipped int `json:"skipped"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v (본문: %s)", err, rec.Body.String())
	}
	// 스캔+생성+스킵이 스캔 수와 일치하는지만 확인 — 원천이 DB에 따라 다를 수 있다.
	if resp.Scanned != resp.Created+resp.Skipped {
		t.Errorf("scanned = %d, created+skipped = %d — 불일치", resp.Scanned, resp.Created+resp.Skipped)
	}
}
