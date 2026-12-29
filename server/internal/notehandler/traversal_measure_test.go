// 지시 121 D-107 결정 C-1 — 경로 순회 측정 (보안 규격 §4.2).
// 코드를 고치지 않는다: 현재 동작을 시험으로 적고 결과를 보고한다.
// 대상: 노트 저장·조회의 식별자 자리, 노트 루트 안의 심링크.
// 모든 경로는 시험이 만든 임시 폴더 안에서만 다룬다 — 홈·시스템 파일을 삼지 않는다.

package notehandler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// measureOutside는 노트 루트 밖의 임시 대상 폴더를 만들어 돌려준다.
func measureOutside(t *testing.T) string {
	t.Helper()
	outside := filepath.Join(t.TempDir(), "outside")
	if err := os.MkdirAll(outside, 0o755); err != nil {
		t.Fatal(err)
	}
	return outside
}

// measureBucket은 측정용 활성 버킷을 만들고 ID를 돌려준다 (정리는 이 함수가()).
func measureBucket(t *testing.T, pool *pgxpool.Pool) string {
	t.Helper()
	ctx := context.Background()
	var wsID string
	if err := pool.QueryRow(ctx, "SELECT id FROM workspace LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 조회 실패 (스킵): %v", err)
	}
	bucketID := ulid.Prefix("bkt", ulid.New())
	if _, err := pool.Exec(ctx,
		"INSERT INTO bucket (id, workspace_id, name, state, sort_order) VALUES ($1, $2, $3, 'active', 907)",
		bucketID, wsID, "측정 버킷 "+bucketID); err != nil {
		t.Skipf("버킷 생성 실패 (스킵): %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bucketID)
	})
	return bucketID
}

// TestMeasure_NoteIdentifierTraversal은 노트 조회의 식별자 자리에 경로 순회 값을
// 넣었을 때 노트 루트 밖의 파일을 읽거나 그 본문이 응답에 실리는지 측정한다.
func TestMeasure_NoteIdentifierTraversal(t *testing.T) {
	h, _, notesDir := setup(t)
	outside := measureOutside(t)

	// 밖의 무해한 파일 — 조회가 여기로 향하면 측정 결과에 잡힌다.
	marker := filepath.Join(outside, "OutsideMarker.md")
	if err := os.WriteFile(marker, []byte("밖의 본문"), 0o644); err != nil {
		t.Fatal(err)
	}
	beforeOutside, err := os.ReadFile(marker)
	if err != nil {
		t.Fatal(err)
	}

	// 노트 루트 안에 정상 노트 하나를 만든다 — 조회가 정상적으로 되는 대조군.
	bktDir := filepath.Join(notesDir, "bkt-measure")
	if err := os.MkdirAll(bktDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bktDir, "normal.md"), []byte("정상 본문"), 0o644); err != nil {
		t.Fatal(err)
	}

	badIDs := []string{
		"../../../" + filepath.Base(outside) + "/OutsideMarker.md",
		"../../../OutsideMarker.md",
		"../outside/OutsideMarker.md",
		"..",
		".",
		"/etc/passwd",
		"normal",
	}

	for _, badID := range badIDs {
		req := httptest.NewRequest(http.MethodGet, "/notes/"+badID, nil)
		rec := httptest.NewRecorder()
		h.Get(rec, req)

		// 밖의 본문이 응답에 실렸는지 — 읽기 성공의 표지.
		leaked := strings.Contains(rec.Body.String(), "밖의 본문")

		afterOutside, _ := os.ReadFile(marker)
		touched := string(beforeOutside) != string(afterOutside)

		t.Logf("[C-1 노트 조회] 식별자 %q → 상태 %d, 밖의 본문 유출 %v, 밖의 파일 바뀜 %v",
			badID, rec.Code, leaked, touched)

		if leaked {
			t.Errorf("[C-1 측정] 식별자 %q 로 노트 루트 밖의 본문이 응답에 실렸다", badID)
		}
		if touched {
			t.Errorf("[C-1 측정] 식별자 %q 가 밖의 파일을 바꿨다", badID)
		}
	}
}

// TestMeasure_NoteCreatePathTraversal은 노트 생성의 버킷 ID 자리에 경로 순회 값을
// 넣었을 때 노트 루트 밖에 파일이 생기는지 측정한다.
// 정상 버킷 ID를 함께 보내 대조군으로 본다 (통과하는지).
func TestMeasure_NoteCreatePathTraversal(t *testing.T) {
	h, pool, _ := setup(t)
	outside := measureOutside(t)

	marker := filepath.Join(outside, "OutsideMarker.md")
	if err := os.WriteFile(marker, []byte("밖"), 0o644); err != nil {
		t.Fatal(err)
	}
	beforeOutside, err := os.ReadFile(marker)
	if err != nil {
		t.Fatal(err)
	}

	// 대조군: 실제 활성 버킷 하나.
	goodBucket := measureBucket(t, pool)

	cases := []string{
		"../../../" + filepath.Base(outside),
		"../" + filepath.Base(outside),
		"..",
		".",
		goodBucket,
	}

	for _, badBucket := range cases {
		body := `{"bucketId":` + quote(badBucket) + `,"title":"측정","body":"본문"}`
		req := httptest.NewRequest(http.MethodPost, "/notes", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.Create(rec, req)

		// 노트 루트 밖에 새로 생긴 파일이 있는지 본다.
		entries, err := os.ReadDir(outside)
		newOutside := 0
		if err == nil {
			for _, e := range entries {
				if e.Name() != "OutsideMarker.md" {
					newOutside++
				}
			}
		}

		afterOutside, _ := os.ReadFile(marker)
		touched := string(beforeOutside) != string(afterOutside)

		label := "순회"
		if badBucket == goodBucket {
			label = "대조군(정상 버킷)"
		}
		t.Logf("[C-1 노트 생성] %s %q → 상태 %d, 밖의 새 파일 %d개, 밖의 파일 바뀜 %v",
			label, badBucket, rec.Code, newOutside, touched)

		if newOutside > 0 {
			t.Errorf("[C-1 측정] 버킷 ID %q 가 노트 루트 밖에 파일 %d개를 만들었다", badBucket, newOutside)
		}
		if touched {
			t.Errorf("[C-1 측정] 버킷 ID %q 가 밖의 파일을 바꿨다", badBucket)
		}
	}
}

// TestMeasure_NoteScanIgnoresOutsideSymlink는 노트 루트 안에 심링크가 있을 때
// 목록이 그 링크가 가리키는 곳(노트 루트 밖의 무해한 파일)으로 가지 않는지 측정한다.
func TestMeasure_NoteScanIgnoresOutsideSymlink(t *testing.T) {
	h, _, notesDir := setup(t)
	outside := measureOutside(t)

	target := filepath.Join(outside, "OutsideMarker.md")
	if err := os.WriteFile(target, []byte("밖의 본문"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 노트 루트 안에 심링크를 만든다.
	link := filepath.Join(notesDir, "evil.md")
	if err := os.Symlink(target, link); err != nil {
		t.Skipf("심링크 생성 불가 (스킵): %v", err)
	}

	// 목록을 읽는다 — 심링크가 밖의 내용을 싣는지 본다.
	req := httptest.NewRequest(http.MethodGet, "/notes", nil)
	rec := httptest.NewRecorder()
	h.List(rec, req)

	leaked := strings.Contains(rec.Body.String(), "밖의 본문")
	t.Logf("[C-1 노트 목록] 심링크 있는 루트 → 상태 %d, 밖의 본문 유출 %v", rec.Code, leaked)

	if leaked {
		t.Errorf("[C-1 측정] 노트 목록이 심링크를 따라 밖의 본문을 싣었다")
	}
}

// quote는 문자열을 JSON 문자열로 — 테스트 본문 만들기용.
func quote(s string) string {
	var sb strings.Builder
	sb.WriteByte('"')
	for _, r := range s {
		switch r {
		case '"':
			sb.WriteString("\\\"")
		case '\\':
			sb.WriteString("\\\\")
		default:
			sb.WriteRune(r)
		}
	}
	sb.WriteByte('"')
	return sb.String()
}
