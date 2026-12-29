// 지시 37 (B) D-28: 저장소 연결 입력 검증 테스트.
// 저장소 연결은 로컬 파일 시스템 경로나 원격 저장소 주소를 받는다.
// 원격 저장소(git@, https://, ssh:// 등)는 아직 지원하지 않으므로 거부한다.
// 로컬 경로는 환경변수 REPO_ROOT 아래에만 존재해야 하며, 경로 탈출을 시도하면 거부한다.
// 통과해도 추출 미지원 동안에는 잡을 만들지 않는다 (501 반환).

package ingesthandler

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestRepoPathValidationRejectsURL은 원격 저장소 URL을 거부하는지 확인한다.
func TestRepoPathValidationRejectsURL(t *testing.T) {
	tests := []struct {
		name  string
		input string
	}{
		{"http URL", "http://github.com/user/repo.git"},
		{"https URL", "https://github.com/user/repo.git"},
		{"git@ SSH", "git@github.com:user/repo.git"},
		{"ssh:// URL", "ssh://git@github.com/user/repo.git"},
		{"ftp URL", "ftp://example.com/repo"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// REPO_ROOT를 설정해도 URL은 거부해야 한다.
			t.Setenv("REPO_ROOT", "/tmp")
			_, err := validateRepoPath(tt.input)
			if err == nil {
				t.Fatalf("URL이 거부되지 않음: %s", tt.input)
			}
			var pathErr repoPathValidationError
			if !strings.Contains(err.Error(), "원격 저장소 주소는 아직 지원하지 않습니다") {
				t.Errorf("오류 메시지 = %q, '원격 저장소 주소는 아직 지원하지 않습니다' 기대", err.Error())
			}
			_ = pathErr
		})
	}
}

// TestRepoPathValidationRequiresRepoRoot는 REPO_ROOT 미설정 시 거부를 확인한다.
func TestRepoPathValidationRequiresRepoRoot(t *testing.T) {
	// REPO_ROOT를 빈 문자열로 설정.
	t.Setenv("REPO_ROOT", "")

	_, err := validateRepoPath("/some/path")
	if err == nil {
		t.Fatal("REPO_ROOT 미설정인데 통과함")
	}
	if !strings.Contains(err.Error(), "저장소 루트 미설정") {
		t.Errorf("오류 메시지 = %q, '저장소 루트 미설정' 기대", err.Error())
	}
}

// TestRepoPathValidationRejectsPathTraversal은 '..' 탈출을 거부하는지 확인한다.
func TestRepoPathValidationRejectsPathTraversal(t *testing.T) {
	tmpDir := t.TempDir()
	t.Setenv("REPO_ROOT", tmpDir)

	tests := []struct {
		name  string
		input string
	}{
		{"상위DIR 탈출", "../etc/passwd"},
		{"상위DIR 숨김", "subdir/../../etc/passwd"},
		{"절대 경로 루트 밖", "/etc/passwd"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := validateRepoPath(tt.input)
			if err == nil {
				t.Fatalf("경로 탈출이 거부되지 않음: %s", tt.input)
			}
			if !strings.Contains(err.Error(), "허용되지 않는 경로입니다") &&
				!strings.Contains(err.Error(), "존재하지 않는 경로입니다") {
				t.Errorf("오류 메시지 = %q, 경로 거부 메시지 기대", err.Error())
			}
		})
	}
}

// TestRepoPathValidationRejectsSymlinkOutside는 루트 밖 심링크를 거부하는지 확인한다.
func TestRepoPathValidationRejectsSymlinkOutside(t *testing.T) {
	tmpDir := t.TempDir()
	t.Setenv("REPO_ROOT", tmpDir)

	// 루트 밖 디렉토리 생성.
	outsideDir := t.TempDir()

	// 루트 안에 심링크 생성 (루트 밖을 가리킴).
	linkPath := filepath.Join(tmpDir, "link")
	if err := os.Symlink(outsideDir, linkPath); err != nil {
		t.Skipf("심링크 생성 실패 (스킵): %v", err)
	}

	_, err := validateRepoPath(linkPath)
	if err == nil {
		t.Fatal("루트 밖 심링크가 거부되지 않음")
	}
	// 심링크 해석 후 루트 밖이므로 거부되어야 한다.
	if !strings.Contains(err.Error(), "허용되지 않는 경로입니다") &&
		!strings.Contains(err.Error(), "존재하지 않는 경로입니다") {
		t.Errorf("오류 메시지 = %q, 경로 거부 메시지 기대", err.Error())
	}
}

// TestRepoPathValidationAcceptsValidDir는 루트 아래 정상 디렉토리를 허용하는지 확인한다.
func TestRepoPathValidationAcceptsValidDir(t *testing.T) {
	tmpDir := t.TempDir()
	t.Setenv("REPO_ROOT", tmpDir)

	// 루트 아래 서브디렉토리 생성.
	subDir := filepath.Join(tmpDir, "repos", "demo")
	if err := os.MkdirAll(subDir, 0o755); err != nil {
		t.Fatalf("서브디렉토리 생성 실패: %v", err)
	}

	resolved, err := validateRepoPath(subDir)
	if err != nil {
		t.Fatalf("정상 디렉토리가 거부됨: %v", err)
	}
	// 심링크 해석으로 경로가 다를 수 있다 — 실제 존재 여부만 확인.
	if _, err := os.Stat(resolved); err != nil {
		t.Errorf("반환 경로의 디렉토리가 존재하지 않음: %v", err)
	}
}

// TestConnectRepoReturns202OnValidPath는 검증 통과 후 잡을 만들고 202를 반환하는지 확인한다.
// 지시 42 D-34: 501을 풀고 저장소 인제스트로 전환.
func TestConnectRepoReturns501OnValidPath(t *testing.T) {
	h, pool := setup(t)
	bktID := seedBucket(t, pool)

	// 임시 디렉토리를 REPO_ROOT로 설정하고 그 아래 경로로 테스트.
	tmpDir := t.TempDir()
	t.Setenv("REPO_ROOT", tmpDir)
	subDir := filepath.Join(tmpDir, "repos")
	if err := os.Mkdir(subDir, 0o755); err != nil {
		t.Fatalf("임시 디렉토리 생성 실패: %v", err)
	}

	body := `{"path":"` + subDir + `"}`
	rec := do(t, h, "POST", "/buckets/"+bktID+"/ingest/repos", "bucketId", bktID, body)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("상태 = %d, 기대 202 (본문: %s)", rec.Code, rec.Body.String())
	}

	// 응답 본문에 임시 루트 절대 경로가 없어야 한다 (보안).
	bodyStr := rec.Body.String()
	if strings.Contains(bodyStr, tmpDir) {
		t.Errorf("응답 본문에 절대 경로 노출: %s", bodyStr)
	}

	// 잡 1행이 생성됐는지 확인.
	var count int
	err := pool.QueryRow(context.Background(),
		"SELECT COUNT(*) FROM ingest_job WHERE bucket_id = $1 AND kind = 'repository'", bktID).Scan(&count)
	if err != nil {
		t.Fatalf("잡 수 조회 실패: %v", err)
	}
	if count != 1 {
		t.Errorf("잡 수 = %d, 기대 1", count)
	}
}

// TestDisconnectRepoRejectsURL은 연결 해제에서도 URL을 거부하는지 확인한다.
func TestDisconnectRepoRejectsURL(t *testing.T) {
	h, _ := setup(t)

	body := `{"bucketId":"bkt-test","path":"https://github.com/user/repo.git"}`
	rec := do(t, h, "POST", "/ingest/repositories", "", "", body)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}

	var problem struct {
		Type   string `json:"type"`
		Detail string `json:"detail"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &problem); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	// 지시 123 D-109: 422 자리이므로 코드가 unprocessable 로 바뀌었다 (상태는 그대로 422).
	if !strings.HasSuffix(problem.Type, "/unprocessable") {
		t.Errorf("problem type = %s, unprocessable 기대", problem.Type)
	}
	if !strings.Contains(problem.Detail, "원격 저장소 주소는 아직 지원하지 않습니다") {
		t.Errorf("detail = %q, 원격 저장소 거부 메시지 기대", problem.Detail)
	}
}

// TestDisconnectRepoReturns422WithoutRepoRoot는 연결 해제에서 REPO_ROOT 미설정 시 422를 확인한다.
func TestDisconnectRepoReturns422WithoutRepoRoot(t *testing.T) {
	h, _ := setup(t)

	t.Setenv("REPO_ROOT", "")

	body := `{"bucketId":"bkt-test","path":"/some/path"}`
	rec := do(t, h, "POST", "/ingest/repositories", "", "", body)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("상태 = %d, 기대 422 (본문: %s)", rec.Code, rec.Body.String())
	}

	var problem struct {
		Detail string `json:"detail"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &problem); err != nil {
		t.Fatalf("본문 파싱 실패: %v", err)
	}
	if !strings.Contains(problem.Detail, "저장소 루트 미설정") {
		t.Errorf("detail = %q, '저장소 루트 미설정' 기대", problem.Detail)
	}
}
