// 흐름 I — 백업 복원·백업 삭제를 격리 스키마 + 임시 폴더에서 실행 검증 (지시 89 D-75).
//
// 왜 이 테스트가 필요한가: 복원은 파일만 다루고(DB 행을 덮어쓰지 않음), 삭제는
// backup 행과 백업 폴더만 지운다. 즉 격리 스키마 + 임시 폴더(e2eTempPaths)면
// 개발 데이터에 닿지 않고 부를 수 있다. 이 테스트는 그 조건에서 복원·삭제를 실행으로
// 검증하고, 명세 검증 열을 '코드'에서 '실행'으로 바꾼다.
//
// 단언 원칙: 복원 실패 뒤 현재 파일이 반쯤 바뀐 채 남는 것은 데이터 손실 — 서버 버그다.
package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestE2EFlowIBackupRestore는 백업 복원·삭제를 격리 스키마에서 부른다.
func TestE2EFlowIBackupRestore(t *testing.T) {
	env := newIsoEnv(t)
	isoSetupAndLogin(t, env, "흐름I")

	// (가) 다섯 경로가 임시 폴더 아래인지 확인 — 하나라도 기본값이면 실패.
	t.Run("00 다섯 경로가 임시 폴더 아래다", func(t *testing.T) {
		root := env.root
		checks := []struct{ name, path string }{
			{"스토어", env.paths.StoresDir},
			{"노트", env.paths.NotesDir},
			{"업로드", env.paths.UploadsDir},
			{"링크", env.paths.LinksDir},
			{"백업", env.paths.BackupRoot},
		}
		for _, c := range checks {
			abs, err := filepath.Abs(c.path)
			if err != nil {
				t.Fatalf("%s 경로 정규화 실패: %v", c.name, err)
			}
			absRoot, err := filepath.Abs(root)
			if err != nil {
				t.Fatalf("루트 정규화 실패: %v", err)
			}
			if !strings.HasPrefix(abs, absRoot+string(filepath.Separator)) {
				t.Errorf("%s 경로가 임시 폴더 밖: %s (루트: %s)", c.name, abs, absRoot)
			}
		}
	})

	st := &flowIState{}

	// 버킷 생성 — 백업 대상이 될 활성 버킷.
	t.Run("01 버킷을 만든다", func(t *testing.T) {
		res := env.client.post("/api/v1/buckets/", map[string]any{
			"name":       "흐름I 백업 버킷",
			"ingestMode": "manual",
			"sortOrder":  996,
		})
		res.wantStatus(t, http.StatusCreated, "버킷 생성")
		st.bucketID = str(t, res.JSON(t), "id")
	})

	// 노트·업로드·링크·스토어 자리에 파일을 심는다.
	// 스토어 파일은 relate가 없어도 되는 형태로 (단순 텍스트 — 그래프는 선택 범위).
	t.Run("02 백업 대상 파일을 심는다", func(t *testing.T) {
		// 노트 파일.
		notePath := filepath.Join(env.paths.NotesDir, "note-1.md")
		if err := os.WriteFile(notePath, []byte("# 노트 1\n원본 내용"), 0o644); err != nil {
			t.Fatalf("노트 파일 쓰기 실패: %v", err)
		}
		st.notePath = notePath

		// 업로드 파일.
		uploadPath := filepath.Join(env.paths.UploadsDir, "upload-1.txt")
		if err := os.WriteFile(uploadPath, []byte("업로드 원본"), 0o644); err != nil {
			t.Fatalf("업로드 파일 쓰기 실패: %v", err)
		}
		st.uploadPath = uploadPath

		// 링크 기록 파일.
		linkPath := filepath.Join(env.paths.LinksDir, "links-1.md")
		if err := os.WriteFile(linkPath, []byte("링크 원본"), 0o644); err != nil {
			t.Fatalf("링크 파일 쓰기 실패: %v", err)
		}
		st.linkPath = linkPath

		// 스토어 파일 — 활성 버킷의 .rl 파일 (단순 텍스트 — relate 없이도 백업 대상).
		storePath := filepath.Join(env.paths.StoresDir, st.bucketID+".rl")
		if err := os.WriteFile(storePath, []byte("스토어 원본"), 0o644); err != nil {
			t.Fatalf("스토어 파일 쓰기 실패: %v", err)
		}
		st.storePath = storePath
	})

	// 백업을 만들고 완료까지 기다린다 (기존 흐름 A·D 방식 — 응답에서 상태 확인).
	t.Run("03 백업을 만들고 완료된다", func(t *testing.T) {
		res := env.client.post("/api/v1/backups", map[string]any{
			"kind":          "manual",
			"includesGraph": true,
		})
		res.wantStatus(t, http.StatusAccepted, "백업 실행")

		body := res.JSON(t)
		st.backupID = str(t, body, "id")
		// 흐름 A는 여기서 state=succeeded를 확인한다 — 백업은 동기 실행이라
		// 응답 시점에 이미 완료 상태다 (ExecuteScoped가 핸들러 안에서 호출됨).
		if got := str(t, body, "state"); got != "succeeded" {
			t.Errorf("백업 상태 = %q, 기대 'succeeded'", got)
		}

		// 백업 폴더에 파일이 실제로 생겼는지 확인.
		backupDir := filepath.Join(env.paths.BackupRoot, st.backupID)
		entries, err := os.ReadDir(backupDir)
		if err != nil {
			t.Fatalf("백업 폴더 읽기 실패: %v", err)
		}
		if len(entries) == 0 {
			t.Error("백업 폴더가 비어 있음")
		}
	})

	// 백업 뒤에 파일을 바꾼다: 수정·삭제·추가.
	t.Run("04 백업 뒤에 파일을 바꾼다", func(t *testing.T) {
		// 수정 — 노트 내용을 바꾼다.
		if err := os.WriteFile(st.notePath, []byte("# 노트 1\n수정된 내용"), 0o644); err != nil {
			t.Fatalf("노트 수정 실패: %v", err)
		}
		st.noteModified = true

		// 삭제 — 업로드 파일을 지운다.
		if err := os.Remove(st.uploadPath); err != nil {
			t.Fatalf("업로드 삭제 실패: %v", err)
		}
		st.uploadDeleted = true

		// 추가 — 새 링크 파일을 만든다.
		newLink := filepath.Join(env.paths.LinksDir, "new-link.md")
		if err := os.WriteFile(newLink, []byte("새로 추가된 링크"), 0o644); err != nil {
			t.Fatalf("새 링크 쓰기 실패: %v", err)
		}
		st.newLinkPath = newLink
	})

	// 복원 — 202와 본문(계약 검사).
	t.Run("05 복원을 부르면 202다", func(t *testing.T) {
		res := env.client.post("/api/v1/backups/"+st.backupID+"/restore", nil)
		res.wantStatus(t, http.StatusAccepted, "복원 실행")

		body := res.JSON(t)
		if got := str(t, body, "id"); got != st.backupID {
			t.Errorf("복원 응답 id = %q, 기대 %q", got, st.backupID)
		}
		// restoredFiles가 있는지 확인 (계약 검사가 본문 스키마를 검사한다).
		if _, ok := body["restoredFiles"]; !ok {
			t.Error("복원 응답에 restoredFiles가 없음")
		}
	})

	// 복원 결과를 파일로 단언한다.
	t.Run("06 복원 결과가 파일에 반영됐다", func(t *testing.T) {
		// 수정한 파일은 백업 시점 내용으로 돌아와야 한다.
		data, err := os.ReadFile(st.notePath)
		if err != nil {
			t.Fatalf("노트 읽기 실패: %v", err)
		}
		if string(data) != "# 노트 1\n원본 내용" {
			t.Errorf("복원 후 노트 내용 = %q, 기대 원본 내용", string(data))
		}

		// 삭제한 파일은 다시 있어야 한다.
		if _, err := os.Stat(st.uploadPath); err != nil {
			t.Errorf("복원 후 업로드 파일 없음: %v", err)
		}

		// 새로 추가한 파일의 처리 — 코드가 하는 대로 단언하고 보고에 적는다.
		// Restore는 매니페스트에 있는 파일만 복사하므로, 새로 추가한 파일은
		// 제자리에 남아야 한다 (복원이 지우지 않음).
		if _, err := os.Stat(st.newLinkPath); err != nil {
			t.Errorf("복원 후 새로 추가한 링크 파일 없음 (복원이 지웠다면 보고): %v", err)
		}

		// pre-restore 폴더에 복원 직전 파일(수정본)이 보관됐는지 확인.
		backupDir := filepath.Join(env.paths.BackupRoot, st.backupID)
		entries, err := os.ReadDir(backupDir)
		if err != nil {
			t.Fatalf("백업 폴더 읽기 실패: %v", err)
		}
		var preRestoreFound bool
		for _, e := range entries {
			if strings.HasPrefix(e.Name(), "pre-restore-") && e.IsDir() {
				preRestoreFound = true
				break
			}
		}
		if !preRestoreFound {
			t.Error("pre-restore 폴더가 없음 — 복원 전 파일이 보관됐는지 확인")
		}
	})

	// 오류 경로: 없는 백업 id로 복원 → 404.
	t.Run("07 없는 백업 id로 복원하면 404다", func(t *testing.T) {
		res := env.client.post("/api/v1/backups/bkp-00000000000000000000000000/restore", nil)
		res.wantStatus(t, http.StatusNotFound, "없는 백업 복원")
	})

	// 오류 경로: 대상 스토어 실행 중 → 409 (격리 스키마에 상태 행 직접 수정).
	t.Run("08 스토어 실행 중이면 복원이 409다", func(t *testing.T) {
		// 버킷을 만들 때 스토어 행이 자동으로 생기므로 상태만 바꾼다.
		ctx := context.Background()
		if _, err := env.pool.Exec(ctx,
			"UPDATE bucket_store SET state = 'running', pid = 12345, started_at = now() WHERE bucket_id = $1",
			st.bucketID); err != nil {
			t.Fatalf("스토어 상태 갱신 실패: %v", err)
		}

		res := env.client.post("/api/v1/backups/"+st.backupID+"/restore", nil)
		res.wantStatus(t, http.StatusConflict, "스토어 실행 중 복원")

		// 정리 — 상태를 되돌린다.
		if _, err := env.pool.Exec(ctx,
			"UPDATE bucket_store SET state = 'stopped', pid = NULL, started_at = NULL WHERE bucket_id = $1",
			st.bucketID); err != nil {
			t.Errorf("스토어 상태 되돌리기 실패: %v", err)
		}
	})

	// 오류 경로: 매니페스트 해시 불일치 → 422.
	// 새 백업을 만들어 노트 파일 하나를 망가뜨린다.
	t.Run("09 백업 파일이 망가졌으면 복원이 422다", func(t *testing.T) {
		// 새 백업을 만든다 (기존 것 그대로 —includesGraph=true).
		res := env.client.post("/api/v1/backups", map[string]any{
			"kind":          "manual",
			"includesGraph": true,
		})
		res.wantStatus(t, http.StatusAccepted, "두 번째 백업")
		backupID2 := str(t, res.JSON(t), "id")

		// 노트 파일 하나를 망가뜨린다 (매니페스트 해시와 다른 내용).
		notesDir := filepath.Join(env.paths.BackupRoot, backupID2, "notes")
		notePath := filepath.Join(notesDir, "note-1.md")
		if err := os.WriteFile(notePath, []byte("망가뜨린 내용"), 0o644); err != nil {
			t.Fatalf("노트 파일 쓰기 실패: %v", err)
		}

		// 복원 → 422 (매니페스트 불일치).
		res2 := env.client.post("/api/v1/backups/"+backupID2+"/restore", nil)
		res2.wantStatus(t, http.StatusUnprocessableEntity, "매니페스트 불일치 복원")

		// 현재 파일이 바뀌지 않았는지 확인 (데이터 손실 없음).
		currentNote := filepath.Join(env.paths.NotesDir, "note-1.md")
		data, err := os.ReadFile(currentNote)
		if err != nil {
			t.Fatalf("현재 노트 읽기 실패: %v", err)
		}
		// 직전 단계(06)에서 원본으로 복원된 상태이므로 원본 내용이어야 한다.
		if string(data) != "# 노트 1\n원본 내용" {
			t.Errorf("실패한 복원 후 노트 내용 = %q, 기대 원본 내용 (데이터 손실)", string(data))
		}
	})

	// DELETE /backups/{backupId} → 204, 목록 재조회에서 사라짐, 백업 폴더가 없어짐.
	t.Run("10 백업을 삭제하면 204다", func(t *testing.T) {
		res := env.client.del("/api/v1/backups/" + st.backupID)
		res.wantStatus(t, http.StatusNoContent, "백업 삭제")

		// 목록 재조회에서 사라졌는지 확인.
		list := env.client.get("/api/v1/backups/")
		list.wantStatus(t, http.StatusOK, "백업 목록")
		for _, it := range list.Arr(t, "items") {
			if str0(it, "id") == st.backupID {
				t.Errorf("삭제 후 목록에 백업(%s)이 남아 있음", st.backupID)
			}
		}

		// 백업 폴더가 없어졌는지 확인.
		backupDir := filepath.Join(env.paths.BackupRoot, st.backupID)
		if _, err := os.Stat(backupDir); !os.IsNotExist(err) {
			t.Errorf("삭제 후 백업 폴더가 남아 있음 (또는 다른 오류): %v", err)
		}

		// 같은 id 다시 삭제 — 지시 90 D-76으로 서버가 멱등(204)을 낸다.
		// 이제 계약 검사 대상이므로 클라이언트로 부른다.
		res2 := env.client.del("/api/v1/backups/" + st.backupID)
		res2.wantStatus(t, http.StatusNoContent, "두 번째 삭제 (멱등)")
	})

	// 지시 122 D-108 결정 2 — 매니페스트 재봉(파일과 매니페스트를 같이 고침)은
	// 파일별 해시만으로는 통과하지만, 매니페스트 바이트의 SHA-256 을 DB 의
	// content_hash 와 먼저 대조하므로 이제 거부된다. 응답은 기존 오류 응답이고
	// 계약 검사(마지막)를 그대로 지난다.
	t.Run("09b 매니페스트를 재봉해도 복원이 422다", func(t *testing.T) {
		res := env.client.post("/api/v1/backups", map[string]any{
			"kind":          "manual",
			"includesGraph": true,
		})
		res.wantStatus(t, http.StatusAccepted, "세 번째 백업")
		backupID3 := str(t, res.JSON(t), "id")

		// 재봉: 대상 노트 한 단어를 바꾸고, 그 새 해시를 매니페스트에 다시 쓴다.
		backupNotesDir := filepath.Join(env.paths.BackupRoot, backupID3, "notes")
		tamperedNote := filepath.Join(backupNotesDir, "note-1.md")
		data, err := os.ReadFile(tamperedNote)
		if err != nil {
			t.Fatalf("백업 노트 읽기 실패: %v", err)
		}
		if err := os.WriteFile(tamperedNote, []byte(strings.Replace(string(data), "원본", "변조", 1)), 0o644); err != nil {
			t.Fatalf("백업 노트 변조 실패: %v", err)
		}
		manifestPath := filepath.Join(env.paths.BackupRoot, backupID3, "manifest.json")
		resealManifestForE2E(t, manifestPath, tamperedNote)

		// 복원 → 422 (기존 오류 응답 — 매니페스트 불일치).
		res2 := env.client.post("/api/v1/backups/"+backupID3+"/restore", nil)
		res2.wantStatus(t, http.StatusUnprocessableEntity, "재봉한 매니페스트 복원")

		// 현재 데이터가 하나도 바뀌지 않았는지 (데이터 손실 없음).
		current := filepath.Join(env.paths.NotesDir, "note-1.md")
		got, err := os.ReadFile(current)
		if err != nil {
			t.Fatalf("현재 노트 읽기 실패: %v", err)
		}
		if string(got) != "# 노트 1\n원본 내용" {
			t.Errorf("재봉한 백업의 복원 뒤 노트 내용 = %q, 기대 원본 내용 (데이터 손실)", string(got))
		}

		// 정리 — 이 단계가 만든 백업은 지운다.
		env.client.del("/api/v1/backups/"+backupID3).wantStatus(t, http.StatusNoContent, "재봉 백업 삭제")
	})

	// 지시 122 결정 6 — 백업 삭제의 식별자 자리에 경로 순회·인코딩 값을 넣는다.
	// 판정 기준은 '루트 밖 파일이 지워졌는지'뿐이다. 삭제는 멱등(지시 90 D-76)이라
	// 없는 식별자도 204를 내고, 라우터는 경로를 정규화하지 않으므로 순회 세그먼트가
	// 식별자 자리에 그대로 들어온다. 따라서 응답 상태는 판정 근거가 되지 않는다.
	// 대상은 시험이 만든 임시 폴더 안의 무해한 파일뿐이다.
	t.Run("09c 삭제 식별자에 경로 순회를 넣어도 루트 밖은 안 지워진다", func(t *testing.T) {
		// 백업 루트 밖의 임시 대상 파일 — 삭제 경로가 새면 이것이 사라져야 한다.
		outside := filepath.Join(env.root, "outside-target")
		if err := os.MkdirAll(outside, 0o755); err != nil {
			t.Fatalf("대상 폴더 생성 실패: %v", err)
		}
		outsideFile := filepath.Join(outside, "keep-me.md")
		if err := os.WriteFile(outsideFile, []byte("남아 있어야 한다"), 0o644); err != nil {
			t.Fatalf("대상 파일 쓰기 실패: %v", err)
		}

		// 삭제 식별자 자리에 넣을 값들 — 마지막이 임시 대상 폴더의 이름이다.
		ids := []string{
			"../../../" + filepath.Base(outside) + "/keep-me.md",
			"../" + filepath.Base(outside),
			"..",
			".",
			"%2e%2e%2fkeep-me.md",
			"/etc",
			"bkp-00000000000000000000000000",
		}
		for _, id := range ids {
			res := env.client.del("/api/v1/backups/" + id)
			// 상태는 멱등 때문에 모두 204일 수 있다 — 기록만 하고 판정하지 않는다.
			// 대신 '그 요청이 어떤 경로를 보냈는지'를 함께 남긴다 (라우터 정규화 확인).
			t.Logf("[결정 6] 삭제 식별자 %q → 상태 %d", id, res.Status)

			// 이 식별자 때문에 루트 밖 파일이 사라졌는지 — 즉시 본다.
			if _, err := os.Stat(outsideFile); err != nil {
				t.Errorf("[결정 6] 식별자 %q 뒤 백업 루트 밖의 파일이 사라졌다: %v", id, err)
				break
			}
		}

		// 전부가 끝난 뒤에도 남아 있는지 다시 확인한다.
		if _, err := os.Stat(outsideFile); err != nil {
			t.Errorf("[결정 6] 모든 삭제 뒤 백업 루트 밖의 파일이 사라졌다: %v", err)
		}
	})

	// 호출 기록을 전역 모음에 합쳐 계약 검사를 태운다.
	e2eGlobalCalls.mu.Lock()
	e2eGlobalCalls.calls = append(e2eGlobalCalls.calls, env.calls.calls...)
	e2eGlobalCalls.mu.Unlock()
	e2eCheckContract(t)
}

// resealManifestForE2E는 매니페스트의 파일별 해시를 실제 파일에 맞춰 다시 쓴다.
// 재봉 시험이 쓴다 — 매니페스트만 고치면 파일별 대조가 잡지만, 재봉하면 잡지
// 못해야 하므로 이 지시(지시 122 결정 2)가 매니페스트 자체의 해시로 막는다.
func resealManifestForE2E(t *testing.T, manifestPath, tamperedFile string) {
	t.Helper()
	raw, err := os.ReadFile(manifestPath)
	if err != nil {
		t.Fatalf("매니페스트 읽기 실패: %v", err)
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("매니페스트 파싱 실패: %v", err)
	}
	// 파일별 해시 항목을 실제 파일 해시로 바꾼다.
	files, ok := m["files"].([]any)
	if !ok || len(files) == 0 {
		t.Fatalf("매니페스트에 파일 항목이 없음")
	}
	// 파일별 해시 항목을 실제 파일에 맞춰 다시 쓴다.
	// 지시 123: 크기(size)도 함께 갱신한다 — 변조로 바이트 수가 달라졌으면
	// 크기 대조가 먼저 잡아 재봉이 성립하지 않으므로, 재봉의 뜻을 확인하려면
	// 크기와 해시를 모두 실제 값으로 맞춰야 한다.
	newData := mustReadForE2E(t, tamperedFile)
	sum := sha256.Sum256(newData)
	newHex := hex.EncodeToString(sum[:])
	replaced := make([]any, len(files))
	for i, f := range files {
		mm, ok := f.(map[string]any)
		if !ok {
			t.Fatalf("매니페스트 항목 형태가 이상함: %T", f)
		}
		cp := map[string]any{}
		for k, v := range mm {
			cp[k] = v
		}
		// 대상 파일만 고친다 — 경로는 백업 폴더 기준이라 이름 끝으로 맞춘다.
		if p, ok := cp["path"].(string); ok && sameBackupFile(p, tamperedFile) {
			if _, has := cp["sha256"]; has {
				cp["sha256"] = newHex
			}
			if _, has := cp["size"]; has {
				cp["size"] = float64(len(newData))
			}
		}
		replaced[i] = cp
	}
	m["files"] = replaced
	out, err := json.Marshal(m)
	if err != nil {
		t.Fatalf("매니페스트 재기록 준비 실패: %v", err)
	}
	if err := os.WriteFile(manifestPath, out, 0o644); err != nil {
		t.Fatalf("매니페스트 재봉 실패: %v", err)
	}
}

// sameBackupFile은 매니페스트 경로가 대상 파일과 같은지 본다.
// 매니페스트 경로는 백업 폴더 기준이라 이름 끝으로 맞춘다.
func sameBackupFile(manifestPath, targetFile string) bool {
	return strings.HasSuffix(manifestPath, filepath.Base(targetFile))
}

// mustReadForE2E는 파일을 읽고 실패하면 멈춘다.
func mustReadForE2E(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("파일 읽기 실패: %v", err)
	}
	return data
}

// flowIState는 단계 사이 값을 옮긴다.
type flowIState struct {
	bucketID      string
	backupID      string
	notePath      string
	uploadPath    string
	linkPath      string
	storePath     string
	noteModified  bool
	uploadDeleted bool
	newLinkPath   string
}
