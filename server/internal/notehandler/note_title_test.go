// 지시 57 X2 — 노트 제목·경로 응답 검증 (임시 폴더).
// 결정 D-43: 제목의 원본은 본문(마크다운 원본), 응답 경로는 노트 루트 기준 상대 경로.
// 검증 성격: 화면과 클라이언트에 서버 절대 경로가 새지 않는다.

package notehandler

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// TestNoteTitleAndPath는 생성 → 조회 → 목록 → 저장에서 제목·경로가 같은 규칙을
// 따르는지 검증한다 (결정 D-43 (1)(3)(5)).
func TestNoteTitleAndPath(t *testing.T) {
	h, pool, notesDir := setup(t)

	var wsID string
	if err := pool.QueryRow(context.Background(),
		"SELECT id FROM workspace LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음: %v", err)
	}
	bktID := "bkt-" + ulid.New()
	if _, err := pool.Exec(context.Background(),
		"INSERT INTO bucket (id, workspace_id, name, sort_order) VALUES ($1, $2, '제목경로테스트', 993)",
		bktID, wsID); err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})

	// ── 생성: 본문에 제목 줄이 있으면 그 글자가 제목이 된다 ──────────────
	body := `{"bucketId":"` + bktID + `","title":"요청 제목","body":"# 아키텍처 결정록\n\n본문 내용\n"}`
	rec := do(t, h, "POST", "/notes", "", "", body)
	if rec.Code != http.StatusCreated {
		t.Fatalf("생성 상태 = %d, 기대 201 (본문: %s)", rec.Code, rec.Body.String())
	}

	var created struct {
		ID    string `json:"id"`
		Title string `json:"title"`
		Path  string `json:"path"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatalf("생성 본문 파싱 실패: %v", err)
	}
	if created.ID == "" {
		t.Fatal("생성 응답에 노트 ID 가 없음")
	}

	// 제목은 요청 제목이 아니라 본문의 1단계 제목 줄 (결정 D-43 (1)).
	if created.Title != "아키텍처 결정록" {
		t.Errorf("생성 제목 = %q, 기대 '아키텍처 결정록'", created.Title)
	}
	// 경로는 상대 경로 (결정 D-43 (5)).
	if want := bktID + "/" + created.ID + ".md"; created.Path != want {
		t.Errorf("생성 경로 = %q, 기대 %q", created.Path, want)
	}
	// 응답 본문 어디에도 임시 폴더 경로가 없어야 한다.
	if strings.Contains(rec.Body.String(), notesDir) {
		t.Errorf("생성 응답에 서버 경로가 있음: %s", rec.Body.String())
	}

	// 파일에 실제 1단계 제목 줄이 썼는지 확인한다.
	onDisk, err := os.ReadFile(filepath.Join(notesDir, bktID, created.ID+".md"))
	if err != nil {
		t.Fatalf("노트 파일 읽기 실패: %v", err)
	}
	if !strings.HasPrefix(string(onDisk), "# 아키텍처 결정록") {
		t.Errorf("파일 첫 줄이 제목 줄이 아님: %q", firstLine(string(onDisk)))
	}

	// ── 조회: 생성과 같은 제목·경로 ──────────────────────────────────────
	rec = do(t, h, "GET", "/notes/"+created.ID, "noteId", created.ID, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("조회 상태 = %d, 기대 200", rec.Code)
	}
	var got struct {
		Title string `json:"title"`
		Path  string `json:"path"`
		Body  string `json:"body"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("조회 본문 파싱 실패: %v", err)
	}
	if got.Title != "아키텍처 결정록" {
		t.Errorf("조회 제목 = %q, 기대 '아키텍처 결정록'", got.Title)
	}
	if want := bktID + "/" + created.ID + ".md"; got.Path != want {
		t.Errorf("조회 경로 = %q, 기대 %q", got.Path, want)
	}
	if !strings.HasPrefix(got.Body, "# 아키텍처 결정록") {
		t.Errorf("조회 본문 첫 줄이 제목 줄이 아님: %q", firstLine(got.Body))
	}
	if strings.Contains(rec.Body.String(), notesDir) {
		t.Errorf("조회 응답에 서버 경로가 있음: %s", rec.Body.String())
	}

	// ── 목록: 같은 제목·경로 ────────────────────────────────────────────
	rec = do(t, h, "GET", "/notes?bucketId="+bktID, "", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("목록 상태 = %d, 기대 200", rec.Code)
	}
	var listed struct {
		Items []struct {
			ID    string `json:"id"`
			Title string `json:"title"`
			Path  string `json:"path"`
		} `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listed); err != nil {
		t.Fatalf("목록 본문 파싱 실패: %v", err)
	}
	var found bool
	for _, it := range listed.Items {
		if it.ID != created.ID {
			continue
		}
		found = true
		if it.Title != "아키텍처 결정록" {
			t.Errorf("목록 제목 = %q, 기대 '아키텍처 결정록'", it.Title)
		}
		if want := bktID + "/" + created.ID + ".md"; it.Path != want {
			t.Errorf("목록 경로 = %q, 기대 %q", it.Path, want)
		}
	}
	if !found {
		t.Error("목록에 만든 노트가 없음")
	}
	if strings.Contains(rec.Body.String(), notesDir) {
		t.Errorf("목록 응답에 서버 경로가 있음: %s", rec.Body.String())
	}

	// ── 저장: 제목 줄을 바꾸면 조회·목록 제목이 바뀐다 ────────────────────
	newBody := `{"body":"# 바뀐 제목\n\n새 본문\n"}`
	rec = do(t, h, "PUT", "/notes/"+created.ID, "noteId", created.ID, newBody)
	if rec.Code != http.StatusOK {
		t.Fatalf("저장 상태 = %d, 기대 200", rec.Code)
	}
	var saved struct {
		Title string `json:"title"`
		Path  string `json:"path"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &saved); err != nil {
		t.Fatalf("저장 본문 파싱 실패: %v", err)
	}
	if saved.Title != "바뀐 제목" {
		t.Errorf("저장 제목 = %q, 기대 '바뀐 제목'", saved.Title)
	}
	if want := bktID + "/" + created.ID + ".md"; saved.Path != want {
		t.Errorf("저장 경로 = %q, 기대 %q", saved.Path, want)
	}
	if strings.Contains(rec.Body.String(), notesDir) {
		t.Errorf("저장 응답에 서버 경로가 있음: %s", rec.Body.String())
	}

	rec = do(t, h, "GET", "/notes/"+created.ID, "noteId", created.ID, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("재조회 상태 = %d, 기대 200", rec.Code)
	}
	var reGot struct {
		Title string `json:"title"`
		Body  string `json:"body"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &reGot); err != nil {
		t.Fatalf("재조회 본문 파싱 실패: %v", err)
	}
	if reGot.Title != "바뀐 제목" {
		t.Errorf("저장 후 조회 제목 = %q, 기대 '바뀐 제목'", reGot.Title)
	}
	if strings.Contains(reGot.Body, "새 본문") == false {
		t.Error("저장한 본문이 조회에 없음")
	}

	// ── 검색: 제목으로 걸린다 ───────────────────────────────────────────
	rec = do(t, h, "GET", "/notes?q=바뀐", "", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("검색 상태 = %d, 기대 200", rec.Code)
	}
	var searched struct {
		Items []struct {
			ID    string `json:"id"`
			Title string `json:"title"`
		} `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &searched); err != nil {
		t.Fatalf("검색 본문 파싱 실패: %v", err)
	}
	var hit bool
	for _, it := range searched.Items {
		if it.ID == created.ID {
			hit = true
		}
	}
	if !hit {
		t.Errorf("제목으로 검색되지 않음 (결과는 %d건)", len(searched.Items))
	}
}

// TestNoteTitleFromRequestTitle은 제목 줄이 없는 본문에서 요청 제목이
// 쓰는지 확인한다 (결정 D-43 (2)).
func TestNoteTitleFromRequestTitle(t *testing.T) {
	h, pool, notesDir := setup(t)

	var wsID string
	if err := pool.QueryRow(context.Background(),
		"SELECT id FROM workspace LIMIT 1").Scan(&wsID); err != nil {
		t.Skipf("워크스페이스 없음: %v", err)
	}
	bktID := "bkt-" + ulid.New()
	if _, err := pool.Exec(context.Background(),
		"INSERT INTO bucket (id, workspace_id, name, sort_order) VALUES ($1, $2, '제목보충테스트', 992)",
		bktID, wsID); err != nil {
		t.Fatalf("테스트 버킷 생성 실패: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM bucket WHERE id = $1", bktID)
	})

	// 본문에 제목 줄이 없음 → 요청 제목이 맨 앞에 붙고 그 글자가 제목이 된다.
	body := `{"bucketId":"` + bktID + `","title":"게이트 설계 노트","body":"첫째 줄만 있음\n"}`
	rec := do(t, h, "POST", "/notes", "", "", body)
	if rec.Code != http.StatusCreated {
		t.Fatalf("상태 = %d, 기대 201 (본문: %s)", rec.Code, rec.Body.String())
	}
	var resp struct {
		ID    string `json:"id"`
		Title string `json:"title"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if resp.Title != "게이트 설계 노트" {
		t.Errorf("제목 = %q, 기대 '게이트 설계 노트'", resp.Title)
	}

	// 파일에도 제목 줄이 붙어 있어야 한다 — 그래야 다음 조회도 같은 제목이다.
	onDisk, err := os.ReadFile(filepath.Join(notesDir, bktID, resp.ID+".md"))
	if err != nil {
		t.Fatalf("노트 파일 읽기 실패: %v", err)
	}
	if !strings.HasPrefix(string(onDisk), "# 게이트 설계 노트\n") {
		t.Errorf("파일 앞부분 = %q, 기대 '# 게이트 설계 노트\\n'으로 시작", firstLine(string(onDisk)))
	}
	if !strings.Contains(string(onDisk), "첫째 줄만 있음") {
		t.Error("원본 본문이 사라짐")
	}
	if strings.Contains(rec.Body.String(), notesDir) {
		t.Errorf("응답에 서버 경로가 있음: %s", rec.Body.String())
	}
}

// firstLine은 오류 메시지에 쓸 첫 줄 (경로 원문 대신 앞부분만).
func firstLine(s string) string {
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		return s[:i]
	}
	return s
}
