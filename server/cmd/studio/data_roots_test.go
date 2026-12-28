package main

// 지시 56 D-42 (W3a) — 폴더 경로 환경변수 판정 함수 단위 테스트.
// 순수 함수이므로 환경변수를 실제로 바꾸지 않고 인자로 판정한다.

import (
	"path/filepath"
	"strings"
	"testing"
)

// TestResolveRootEnv는 환경변수 판정을 검증한다.
func TestResolveRootEnv(t *testing.T) {
	t.Run("빈 값은 기본값을 쓴다", func(t *testing.T) {
		// 환경변수를 안 정한 상태 — 기존 동작 그대로여야 한다.
		got, err := resolveRootEnv("NOTES_ROOT", "", "ws-local/notes")
		if err != nil {
			t.Fatalf("빈 값에서 오류 = %v, 기대 없음", err)
		}
		if got != "ws-local/notes" {
			t.Errorf("빈 값 결과 = %q, 기대 기본값", got)
		}
	})

	t.Run("절대 경로는 그대로 쓴다", func(t *testing.T) {
		abs := filepath.Join(string(filepath.Separator), "tmp", "test-not-root")
		got, err := resolveRootEnv("NOTES_ROOT", abs, "ws-local/notes")
		if err != nil {
			t.Fatalf("절대 경로에서 오류 = %v, 기대 없음", err)
		}
		if got != abs {
			t.Errorf("절대 경로 결과 = %q, 기대 %q", got, abs)
		}
	})

	t.Run("상대 경로는 오류다", func(t *testing.T) {
		_, err := resolveRootEnv("NOTES_ROOT", "ws-local/notes", "ws-local/notes")
		if err == nil {
			t.Fatal("상대 경로에서 오류가 없음")
		}
		if !strings.Contains(err.Error(), "NOTES_ROOT") {
			t.Errorf("오류에 환경변수 이름이 없음: %q", err.Error())
		}
		if !strings.Contains(err.Error(), "절대 경로") {
			t.Errorf("오류에 절대 경로 요구가 없음: %q", err.Error())
		}
	})

	t.Run("오류 문구에 환경변수 값이 없다", func(t *testing.T) {
		// 경로에는 사용자 폴더 이름이 들어가므로 서버 정보다 — 싣지 않는다.
		secret := "/Users/someone/비밀폴더/노트"
		_, err := resolveRootEnv("NOTES_ROOT", "상대/경로", "기본값")
		if err == nil {
			t.Fatal("오류가 없음")
		}
		if strings.Contains(err.Error(), secret) {
			t.Errorf("오류 문구에 값이 있음: %q", err.Error())
		}
		if strings.Contains(err.Error(), "상대/경로") {
			t.Errorf("오류 문구에 실제 입력 값이 있음: %q", err.Error())
		}
	})

	t.Run("네 개 이름 모두 같은 규칙", func(t *testing.T) {
		for _, name := range []string{envStoresRoot, envNotesRoot, envLinksRoot, envBackupsRoot} {
			t.Run(name, func(t *testing.T) {
				if !strings.HasSuffix(name, "_ROOT") {
					t.Errorf("이름 %q 가 _ROOT 규칙을 따르지 않음", name)
				}
				got, err := resolveRootEnv(name, "", "기본")
				if err != nil || got != "기본" {
					t.Errorf("빈 값 판정 실패: got=%q err=%v", got, err)
				}
				if _, err := resolveRootEnv(name, "상대", "기본"); err == nil {
					t.Errorf("%s 상대 경로에서 오류가 없음", name)
				}
			})
		}
	})
}

// TestDataRoots는 환경변수를 읽는 조립 함수를 검증한다.
// 지시: 환경변수 읽기는 main.go 한 곳이라, 이 함수가 그 한 곳이다.
func TestDataRoots(t *testing.T) {
	t.Run("환경변수가 없으면 전부 기본값", func(t *testing.T) {
		// t.Setenv는 환경변수를 되돌린다 — 다른 테스트에 새지 않는다.
		for _, name := range []string{envStoresRoot, envNotesRoot, envLinksRoot, envBackupsRoot} {
			t.Setenv(name, "")
		}

		got, err := dataRoots()
		if err != nil {
			t.Fatalf("빈 환경변수에서 오류 = %v, 기대 없음", err)
		}
		def := defaultPaths()
		if got.StoresDir != def.StoresDir {
			t.Errorf("스토어 = %q, 기대 기본값 %q", got.StoresDir, def.StoresDir)
		}
		if got.NotesDir != def.NotesDir {
			t.Errorf("노트 = %q, 기대 기본값 %q", got.NotesDir, def.NotesDir)
		}
		if got.LinksDir != def.LinksDir {
			t.Errorf("링크 = %q, 기대 기본값 %q", got.LinksDir, def.LinksDir)
		}
		if got.BackupRoot != def.BackupRoot {
			t.Errorf("백업 = %q, 기대 기본값 %q", got.BackupRoot, def.BackupRoot)
		}
		// 업로드는 기존 UPLOAD_ROOT 동작을 유지한다 — 여기서 바꾸지 않는다.
		if got.UploadsDir != def.UploadsDir {
			t.Errorf("업로드 = %q, 기대 기본값과 같음", got.UploadsDir)
		}
		if got.RelateBin != def.RelateBin {
			t.Errorf("relate = %q, 기대 기본값과 같음", got.RelateBin)
		}
	})

	t.Run("절대 경로를 주면 그대로 쓴다", func(t *testing.T) {
		t.Setenv(envNotesRoot, filepath.Join(string(filepath.Separator), "tmp", "노트"))
		t.Setenv(envStoresRoot, "")
		t.Setenv(envLinksRoot, "")
		t.Setenv(envBackupsRoot, "")

		got, err := dataRoots()
		if err != nil {
			t.Fatalf("오류 = %v, 기대 없음", err)
		}
		if got.NotesDir == defaultPaths().NotesDir {
			t.Error("노트 경로가 기본값 그대로 — 환경변수가 반영되지 않음")
		}
		if !filepath.IsAbs(got.NotesDir) {
			t.Errorf("노트 경로가 절대 경로가 아님")
		}
	})

	t.Run("상대 경로를 주면 오류이고 값이 문구에 없다", func(t *testing.T) {
		t.Setenv(envLinksRoot, "ws-local/links")

		_, err := dataRoots()
		if err == nil {
			t.Fatal("오류가 없음")
		}
		if strings.Contains(err.Error(), "ws-local/links") {
			t.Errorf("오류 문구에 값이 있음: %q", err.Error())
		}
		if !strings.Contains(err.Error(), envLinksRoot) {
			t.Errorf("오류에 환경변수 이름이 없음: %q", err.Error())
		}
	})
}
