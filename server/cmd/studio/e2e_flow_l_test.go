// 흐름 L — 멱등 키의 조립 경로 실행 검증 (지시 98 D-84, 명세 2.5절).
//
// 왜 격리 스키마인가: 멱등 키는 행을 하나 더 만드는지, 테이블 행 수가 몇이
// 됐는지를 세야 한다. 개발 스키마에서는 세지 못한다(다른 테스트의 행이 섞인다).
//
// 확인하는 것 (연산마다):
//
//	(가) 키 없이 두 번 → 잡 둘 (기존 동작 그대로)
//	(나) 같은 키 두 번 → 잡 하나, 두 응답의 잡 식별자 같음, 테이블 행 수 1 증가
//	(다) 규칙을 어긴 키 → 400(validation-failed)
//	(라) 인제스트는 다른 버킷에 같은 키 → 409(idempotency-key-conflict)
//
// 그리고 같은 키로 동시에 8개 요청 → 잡 하나, 500 없음. 유니크 인덱스가
// 동시 요청의 경쟁을 DB 에서 막는 것이 이 지시 저장 방식의 근거다.
//
// t.Logf로 진행만 싣지 않는다 — 전부 단언한다.
package main

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
)

// 멱등 헤더 이름은 공용 패키지의 상수를 쓴다 — 테스트가 문자열을 다시 쓰지 않게.
const idemHeader = "Idempotency-Key"

// 세 연산의 (가)~(라)를 한 자리에 모은 표 검사다.
//
// 잡을 세는 방법은 테이블 행 수다 — 응답의 식별자만 보면 '같은 잡을 돌려줬다'와
// '새로 만들고 같은 값을 우연히 냈다'를 구별할 수 없다.
func TestE2EFlowLIdempotency(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름L 멱등")

	// 저장소 연결은 REPO_ROOT 아래 경로만 받고, 백업은 담을 것이 있어야 실행된다.
	// 둘 다 임시 폴더만 쓴다 (값은 읽거나 출력하지 않는다).
	repoRoot := t.TempDir()
	t.Setenv("REPO_ROOT", repoRoot)
	seedNoteFile(t, env, "멱등 노트")

	t.Run("(가) 키 없이 두 번이면 잡 둘", func(t *testing.T) {
		before := countRows(t, env, "ingest_job")

		bucket := isoBucket(t, env)
		body := map[string]any{"path": isoRepoPath(t, repoRoot, "a")}

		// 키가 없으면 헤더를 붙이지 않는다 — 기존 동작 그대로여야 한다.
		first := env.client.post(isoIngestReposPath(bucket), body)
		first.wantStatus(t, http.StatusAccepted, "저장소 연결 첫 요청")
		second := env.client.post(isoIngestReposPath(bucket), body)
		second.wantStatus(t, http.StatusAccepted, "저장소 연결 두 번째 요청")

		after := countRows(t, env, "ingest_job")
		if after-before != 2 {
			t.Errorf("키 없으면 잡 둘이 만들어져야 한다: 증가 %d (기대 2)", after-before)
		}
		if id := str(t, first.JSON(t), "jobId"); id == str(t, second.JSON(t), "jobId") {
			t.Errorf("키 없으면 다른 잡이어야 한다: 둘 다 %s", id)
		}
	})

	t.Run("(나) 같은 키 두 번이면 잡 하나", func(t *testing.T) {
		before := countRows(t, env, "ingest_job")

		bucket := isoBucket(t, env)
		body := map[string]any{"path": isoRepoPath(t, repoRoot, "b")}

		first := env.client.postWithHeader(isoIngestReposPath(bucket), idemHeader, "lk-repo-1", body)
		first.wantStatus(t, http.StatusAccepted, "멱등 첫 요청")
		second := env.client.postWithHeader(isoIngestReposPath(bucket), idemHeader, "lk-repo-1", body)
		second.wantStatus(t, http.StatusAccepted, "멱등 재전송 — 같은 202")

		firstID := str(t, first.JSON(t), "jobId")
		secondID := str(t, second.JSON(t), "jobId")
		if firstID != secondID {
			t.Errorf("재전송은 같은 잡을 돌려줘야 한다: %s != %s", firstID, secondID)
		}
		after := countRows(t, env, "ingest_job")
		if after-before != 1 {
			t.Errorf("재전송은 행을 늘리지 않아야 한다: 증가 %d (기대 1)", after-before)
		}
	})

	t.Run("(다) 규칙을 어긴 키는 400", func(t *testing.T) {
		bucket := isoBucket(t, env)
		body := map[string]any{"path": isoRepoPath(t, repoRoot, "c")}

		// 공백은 허용 글자가 아니다 (명세 2.5절).
		res := env.client.postWithHeader(isoIngestReposPath(bucket), idemHeader, "나쁜 키", body)
		res.wantStatus(t, http.StatusBadRequest, "어긴 키")
		if got := str(t, res.JSON(t), "type"); !hasSuffix(got, "/validation-failed") {
			t.Errorf("오류 코드 = %q, validation-failed 여야 한다", got)
		}
	})

	t.Run("(라) 다른 버킷에 같은 키는 409", func(t *testing.T) {
		bucketA := isoBucket(t, env)
		bucketB := isoBucket(t, env)
		body := map[string]any{"path": isoRepoPath(t, repoRoot, "d")}

		first := env.client.postWithHeader(isoIngestReposPath(bucketA), idemHeader, "lk-cross-1", body)
		first.wantStatus(t, http.StatusAccepted, "첫 버킷 요청")

		// 다른 버킷에 같은 키 — 대상이 다르므로 충돌이다 (명세 2.5절).
		second := env.client.postWithHeader(isoIngestReposPath(bucketB), idemHeader, "lk-cross-1", body)
		second.wantStatus(t, http.StatusConflict, "다른 버킷 재전송")
		if got := str(t, second.JSON(t), "type"); !hasSuffix(got, "/idempotency-key-conflict") {
			t.Errorf("오류 코드 = %q, idempotency-key-conflict 여야 한다", got)
		}
	})

	t.Run("(나) 백업도 같은 규칙", func(t *testing.T) {
		before := countRows(t, env, "backup")

		first := env.client.postWithHeader("/api/v1/backups", idemHeader, "lk-backup-1", map[string]any{})
		first.wantStatus(t, http.StatusAccepted, "백업 첫 요청")
		second := env.client.postWithHeader("/api/v1/backups", idemHeader, "lk-backup-1", map[string]any{})
		second.wantStatus(t, http.StatusAccepted, "백업 재전송")

		if a, b := str(t, first.JSON(t), "id"), str(t, second.JSON(t), "id"); a != b {
			t.Errorf("백업 재전송은 같은 백업을 돌려줘야 한다: %s != %s", a, b)
		}
		after := countRows(t, env, "backup")
		if after-before != 1 {
			t.Errorf("백업 재전송은 행을 늘리지 않아야 한다: 증가 %d (기대 1)", after-before)
		}
	})

	t.Run("(나) 문서 업로드 재전송은 파일을 저장하지 않는다", func(t *testing.T) {
		before := countRows(t, env, "ingest_job")
		bucket := isoBucket(t, env)
		path := isoIngestDocsPath(bucket)

		first := env.client.postMultipartWithHeader(path, idemHeader, "lk-doc-1", "files", "멱등.txt", "첫 번째 내용")
		first.wantStatus(t, http.StatusAccepted, "문서 업로드 첫 요청")
		// 두 번째는 내용이 다른 파일 — 저장하면 잡은 하나인데 파일이 둘이 된다.
		second := env.client.postMultipartWithHeader(path, idemHeader, "lk-doc-1", "files", "멱등2.txt", "두 번째 내용")
		second.wantStatus(t, http.StatusAccepted, "문서 업로드 재전송")

		if a, b := str(t, first.JSON(t), "jobId"), str(t, second.JSON(t), "jobId"); a != b {
			t.Errorf("문서 업로드 재전송은 같은 잡을 돌려줘야 한다: %s != %s", a, b)
		}
		after := countRows(t, env, "ingest_job")
		if after-before != 1 {
			t.Errorf("재전송은 행을 늘리지 않아야 한다: 증가 %d (기대 1)", after-before)
		}
		// 저장된 파일 개수도 본다 — 잡 하나인데 파일이 둘이면 재전송이 저장한 것이다.
		if n := countFilesUnderUploads(t, env); n != 1 {
			t.Errorf("업로드 폴더의 파일 = %d, 기대 1 (재전송의 파일은 저장하지 않는다)", n)
		}
	})

	t.Run("(나) 물리 통합도 같은 키면 잡 하나", func(t *testing.T) {
		before := countRows(t, env, "migration")

		// 병합은 소스 2개 이상이고 확인 토큰 2단계다 (지시 32 D-22).
		// 토큰을 받아야 잡이 생기므로 멱등 검사는 2차 요청에서 본다.
		srcA := isoBucket(t, env)
		srcB := isoBucket(t, env)
		body := map[string]any{"sourceBuckets": []string{srcA, srcB}}

		// 1차는 확인 토큰이 없으므로 422 + 토큰·미리보기다 (지시 32 D-22의 2단계).
		preview := env.client.postWithHeader(isoMigrationPhysicalPath(), idemHeader, "lk-mig-1", body)
		preview.wantStatus(t, http.StatusUnprocessableEntity, "물리 통합 1차(미리보기)")
		token := str(t, preview.JSON(t), "confirmToken")
		if token == "" {
			t.Fatal("미리보기에 확인 토큰이 없다")
		}
		body["confirmToken"] = token

		first := env.client.postWithHeader(isoMigrationPhysicalPath(), idemHeader, "lk-mig-1", body)
		first.wantStatus(t, http.StatusAccepted, "물리 통합 2차(실행)")
		second := env.client.postWithHeader(isoMigrationPhysicalPath(), idemHeader, "lk-mig-1", body)
		second.wantStatus(t, http.StatusAccepted, "물리 통합 재전송")

		if a, b := str(t, first.JSON(t), "migrationId"), str(t, second.JSON(t), "migrationId"); a != b {
			t.Errorf("물리 통합 재전송은 같은 잡을 돌려줘야 한다: %s != %s", a, b)
		}
		after := countRows(t, env, "migration")
		if after-before != 1 {
			t.Errorf("물리 통합 재전송은 행을 늘리지 않아야 한다: 증가 %d (기대 1)", after-before)
		}

		// 진행 중 행(pending)을 남기면 아래 복원 검사가 409로 막힌다
		// (핸들러: 진행 중 마이그레이션이 있으면 거부). 이 검사가 만든 것만 지운다.
		clearPendingMigrations(t, env)
	})

	t.Run("(나) 논리 복원도 같은 키면 잡 하나", func(t *testing.T) {
		before := countRows(t, env, "migration")

		// 복원은 '완료된' 물리 통합만 받으므로 완료 행을 직접 심는다
		// (격리 스키마라 개발 데이터를 건드리지 않는다).
		migID := seedCompletedMigration(t, env)

		// 복원도 확인 토큰 2단계다 (지시 32 D-22). 1차는 422 + 토큰.
		body := map[string]any{"migrationId": migID}
		preview := env.client.postWithHeader(isoMigrationRestorePath(), idemHeader, "lk-restore-1", body)
		preview.wantStatus(t, http.StatusUnprocessableEntity, "논리 복원 1차(미리보기)")
		token := str(t, preview.JSON(t), "confirmToken")
		if token == "" {
			t.Fatal("미리보기에 확인 토큰이 없다")
		}
		body["confirmToken"] = token

		first := env.client.postWithHeader(isoMigrationRestorePath(), idemHeader, "lk-restore-1", body)
		first.wantStatus(t, http.StatusAccepted, "논리 복원 2차(실행)")
		second := env.client.postWithHeader(isoMigrationRestorePath(), idemHeader, "lk-restore-1", body)
		second.wantStatus(t, http.StatusAccepted, "논리 복원 재전송")

		if a, b := str(t, first.JSON(t), "migrationId"), str(t, second.JSON(t), "migrationId"); a != b {
			t.Errorf("논리 복원 재전송은 같은 잡을 돌려줘야 한다: %s != %s", a, b)
		}
		after := countRows(t, env, "migration")
		// 심은 행 1개 + 새 복원 잡 1개 = 2 증가. 재전송은 더 늘리지 않는다.
		if after-before != 2 {
			t.Errorf("논리 복원: 행 증가 = %d, 기대 2 (심은 행 1 + 잡 1)", after-before)
		}
	})

	t.Run("(다) 마이그레이션도 규칙을 어긴 키는 400", func(t *testing.T) {
		body := map[string]any{"sourceBuckets": []string{"b1", "b2"}}
		res := env.client.postWithHeader(isoMigrationPhysicalPath(), idemHeader, "나쁜 키", body)
		res.wantStatus(t, http.StatusBadRequest, "어긴 키")
		if got := str(t, res.JSON(t), "type"); !hasSuffix(got, "/validation-failed") {
			t.Errorf("오류 코드 = %q, validation-failed 여야 한다", got)
		}
	})

	t.Run("동시에 같은 키 여덟 개면 잡 하나", func(t *testing.T) {
		before := countRows(t, env, "ingest_job")
		bucket := isoBucket(t, env)
		body := map[string]any{"path": isoRepoPath(t, repoRoot, "e")}

		const n = 8
		var wg sync.WaitGroup
		codes := make([]int, n)
		wg.Add(n)
		for i := 0; i < n; i++ {
			go func(i int) {
				defer wg.Done()
				// 클라이언트는 테스트 구조체를 공유하지만 읽기만 한다 — 요청은
				// 각각 자기 기록기를 만든다. 동시 요청의 경쟁을 만들기가 이 방법이다.
				codes[i] = env.client.postWithHeader(isoIngestReposPath(bucket), idemHeader, "lk-race-1", body).Status
			}(i)
		}
		wg.Wait()

		for i, code := range codes {
			if code != http.StatusAccepted {
				t.Errorf("%d번째 요청 상태 = %d, 기대 202 (500이 없어야 한다)", i+1, code)
			}
		}
		after := countRows(t, env, "ingest_job")
		if after-before != 1 {
			t.Errorf("동시 요청도 잡 하나여야 한다: 증가 %d (기대 1)", after-before)
		}
	})
}

// isoBucket은 격리 스키마에 활성 버킷 하나를 만들고 식별자를 돌려준다.
func isoBucket(t *testing.T, env *isoEnv) string {
	t.Helper()

	var wsID string
	if err := env.pool.QueryRow(context.Background(),
		"SELECT id FROM workspace ORDER BY created_at ASC LIMIT 1").Scan(&wsID); err != nil {
		t.Fatalf("워크스페이스 조회 실패: %v", err)
	}
	var id string
	err := env.pool.QueryRow(context.Background(),
		`INSERT INTO bucket (id, workspace_id, name, sort_order, state)
		 VALUES ($1, $2, $3, 500, 'active') RETURNING id`,
		flowBucketID(len(flowBuckets)+countFlowBuckets(t, env)), wsID,
		"멱등 버킷-"+newSchemaSuffix(t)).Scan(&id)
	if err != nil {
		t.Fatalf("버킷 생성 실패: %v", err)
	}
	return id
}

// countFlowBuckets는 이 격리 스키마에 이미 만든 버킷 수다 — 식별자 충돌을 피한다.
func countFlowBuckets(t *testing.T, env *isoEnv) int {
	t.Helper()
	var n int
	if err := env.pool.QueryRow(context.Background(), "SELECT count(*) FROM bucket").Scan(&n); err != nil {
		t.Fatalf("버킷 수 조회 실패: %v", err)
	}
	return n
}

// countRows는 테이블 행 수다 — 재전송이 행을 늘리지 않는지 세는 데 쓴다.
func countRows(t *testing.T, env *isoEnv, table string) int {
	t.Helper()

	// 테이블 이름은 이 테스트가 정한 셋뿐이라 그대로 넣는다(값이 아니다).
	switch table {
	case "ingest_job", "backup", "migration":
	default:
		t.Fatalf("세지 않는 테이블: %s", table)
	}

	var n int
	if err := env.pool.QueryRow(context.Background(),
		"SELECT count(*) FROM "+table).Scan(&n); err != nil {
		t.Fatalf("%s 행 수 조회 실패: %v", table, err)
	}
	return n
}

// isoIngestReposPath는 저장소 연결 경로다.
func isoIngestReposPath(bucketID string) string {
	return "/api/v1/buckets/" + bucketID + "/ingest/repos"
}

// isoIngestDocsPath는 문서 업로드 경로다.
func isoIngestDocsPath(bucketID string) string {
	return "/api/v1/buckets/" + bucketID + "/ingest/documents"
}

// countFilesUnderUploads는 업로드 루트 아래 저장된 파일 수다.
//
// 재전송이 파일을 저장하면 잡은 하나인데 파일이 둘이 된다 — 그걸 보는 유일한 방법.
func countFilesUnderUploads(t *testing.T, env *isoEnv) int {
	t.Helper()

	// 조립이 기본값으로 바꿀 수 있으므로 임시 폴더 여부를 직접 보지 말고
	// 이 테스트가 넘긴 경로를 쓴다 (e2eTempPaths가 만드는 업로드 루트).
	root := filepath.Join(env.root, "uploads")
	if _, err := os.Stat(root); err != nil {
		// 다른 이름이면 조립이 넘긴 설정을 본다.
		root = env.paths.UploadsDir
	}
	if root == "" {
		t.Skip("업로드 루트를 정하지 않은 조립")
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatalf("업로드 루트 읽기 실패: %v", err)
	}
	// 저장은 업로드 루트/{잡 식별자}/{파일명} 이다 — 잡 폴더 하나당 파일 하나.
	// 따라서 파일 수 = 잡 폴더 수이고, 재전송이 저장했으면 둘이 된다.
	n := 0
	for _, e := range entries {
		if !e.IsDir() {
			n++
			continue
		}
		sub, err := os.ReadDir(filepath.Join(root, e.Name()))
		if err != nil {
			t.Fatalf("업로드 잡 폴더 읽기 실패: %v", err)
		}
		for _, f := range sub {
			if !f.IsDir() {
				n++
			}
		}
	}
	return n
}

// hasSuffix는 접미사 판정이다 — 오류 코드(type)의 끝부분을 볼 때 쓴다.
func hasSuffix(s, suffix string) bool {
	return len(s) >= len(suffix) && s[len(s)-len(suffix):] == suffix
}

// isoRepoPath는 임시 저장소 루트 아래 폴더를 만들고 그 경로를 돌려준다.
//
// 저장소 연결은 루트 아래 경로만 받는다(REPO_ROOT 검증 — 지시 37 D-28). 실제
// 폴더를 만들어야 검사를 통과한다. 값은 읽거나 출력하지 않는다.
func isoRepoPath(t *testing.T, repoRoot, name string) string {
	t.Helper()
	dir := filepath.Join(repoRoot, name)
	if err := os.MkdirAll(dir, 0o750); err != nil {
		t.Fatalf("저장소 폴더 생성 실패: %v", err)
	}
	return dir
}

// seedNoteFile은 노트 파일 하나를 심는다.
//
// 백업은 담을 것이 하나도 없으면 실패한다(ErrNothingToBackup) — 그 실패는
// 멱등 검사와 무관하므로 검사 앞에 담을 것을 만든다.
func seedNoteFile(t *testing.T, env *isoEnv, title string) {
	t.Helper()
	if err := os.MkdirAll(env.paths.NotesDir, 0o750); err != nil {
		t.Fatalf("노트 폴더 생성 실패: %v", err)
	}
	name := "멱등-" + newSchemaSuffix(t) + ".md"
	if err := os.WriteFile(filepath.Join(env.paths.NotesDir, name),
		[]byte("# "+title+"\n"), 0o640); err != nil {
		t.Fatalf("노트 파일 쓰기 실패: %v", err)
	}
}

// isoMigrationPhysicalPath는 물리 통합 경로다.
func isoMigrationPhysicalPath() string { return "/api/v1/migration/physical" }

// isoMigrationRestorePath는 논리 복원 경로다.
func isoMigrationRestorePath() string { return "/api/v1/migration/restore-logical" }

// seedCompletedMigration은 완료된 물리 통합 행 하나를 심고 식별자를 돌려준다.
//
// 논리 복원은 완료된 잡만 받으므로(handeler: state != 'completed' → 409) 검사
// 앞에 필요한다. 워커를 부리지 않으므로 상태를 직접 완료로 넣는다.
func seedCompletedMigration(t *testing.T, env *isoEnv) string {
	t.Helper()

	srcA := isoBucket(t, env)
	srcB := isoBucket(t, env)

	// CHECK(migration_logical_to_physical_needs_snapshot) — 스냅샷 백업이 필수다.
	bkpID := "bkp-" + ulid.New()
	if _, err := env.pool.Exec(context.Background(),
		`INSERT INTO backup (id, kind, includes_graph, path, state, created_at)
		 VALUES ($1, 'pre_migration', true, $2, 'succeeded', now())`,
		bkpID, "backups/"+bkpID+"/"); err != nil {
		t.Fatalf("스냅샷 백업 심기 실패: %v", err)
	}

	// 형식 제약: mig- 뒤 대문자 ULID 26자 (migration_id_shape).
	id := "mig-" + ulid.New()
	_, err := env.pool.Exec(context.Background(),
		`INSERT INTO migration (id, direction, state, source_bucket_ids, target_bucket_id,
		                       snapshot_backup_id, requested_at)
		 VALUES ($1, 'logical_to_physical'::migration_direction, 'completed',
		         ARRAY[$2::text, $3::text], $4, $5, now())`,
		id, srcA, srcB, srcB, bkpID)
	if err != nil {
		t.Fatalf("완료 마이그레이션 심기 실패: %v", err)
	}
	return id
}

// clearPendingMigrations는 진행 중(pending·running) 마이그레이션 행을 지운다.
//
// 논리 복원은 진행 중 행이 있으면 409로 거부하므로, 앞 검사(물리 통합)가 남긴
// 잡을 정리해야 뒤 검사가 동작한다. 이 스키마는 이 테스트가 만든 것이므로
// 전체를 지워도 안전하다 — 격리 스키마라 다른 테스트의 행이 없다.
func clearPendingMigrations(t *testing.T, env *isoEnv) {
	t.Helper()
	if _, err := env.pool.Exec(context.Background(),
		`DELETE FROM migration WHERE state IN ('pending','running')`); err != nil {
		t.Fatalf("진행 중 마이그레이션 정리 실패: %v", err)
	}
}
