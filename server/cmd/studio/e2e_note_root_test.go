package main

// 지시 56 D-42 (W3b) — 노트 폴더를 환경변수 대신 조립 경로로 바꿀 수 있는지.
//
// 기존 한계(API 명세 §10 L10): 노트·원본 폴더가 서버 실행 폴더 기준 상대 경로라
// 다른 작업 폴더에서 서버를 띄우면 노트를 못 찾는다. 조립이 폴더 경로를 받고
// 환경변수로 재정의할 수 있게 되면서 이 한계가 사라진다.
//
// 검증: 노트를 만들면 조립에 준 임시 폴더에 생기고 기본 폴더에는 안 생긴다.

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestE2ENoteRootIsAssemblyPath는 노트 폴더가 조립 경로를 따르는지 검증한다.
func TestE2ENoteRootIsAssemblyPath(t *testing.T) {
	env, st := newFlowAEnv(t)

	t.Run("01 버킷과 노트를 만든다", func(t *testing.T) {
		st.bucketID = env.e2eCreateBucket(t, "지시56 노트 폴더", 956)

		res := env.client.post("/api/v1/notes", map[string]any{
			"bucketId": st.bucketID,
			"title":    "노트 폴더 위치",
			"body":     "# 노트 폴더 위치\n\n조립이 준 폴더에 써야 한다.\n",
		})
		res.wantStatus(t, http.StatusCreated, "노트 생성")
	})

	t.Run("02 노트는 조립이 준 폴더에 생긴다", func(t *testing.T) {
		// 노트 파일은 {노트 루트}/{버킷 ID}/{노트 ID}.md 에 쓴다.
		bucketDir := filepath.Join(env.paths.NotesDir, st.bucketID)
		entries, err := os.ReadDir(bucketDir)
		if err != nil {
			t.Fatalf("조립 경로 노트 폴더를 읽을 수 없음: %v", err)
		}

		mdCount := 0
		for _, e := range entries {
			if !e.IsDir() && strings.HasSuffix(e.Name(), ".md") {
				mdCount++
			}
		}
		if mdCount == 0 {
			t.Fatalf("조립 경로에 노트 파일이 없음: %s", bucketDir)
		}
	})

	t.Run("03 기본 폴더에는 생기지 않는다", func(t *testing.T) {
		// 지시: 테스트가 실제 작업 폴더를 쓰지 않는다 — 기본 폴더 확인도 읽기만 한다.
		// 기본 폴더가 조립 경로와 같은 폴더면 이 확인은 의미가 없다.
		defaultNotes := defaultPaths().NotesDir
		if filepath.Clean(defaultNotes) == filepath.Clean(env.paths.NotesDir) {
			t.Skip("기본 폴더와 조립 폴더가 같음 — 이 테스트는 둘이 다를 때만 유효")
		}

		bucketDir := filepath.Join(defaultNotes, st.bucketID)
		if _, err := os.Stat(bucketDir); err == nil {
			t.Errorf("기본 폴더에 노트가 생김: %s", bucketDir)
		}
	})

	t.Run("04 노트 파일을 서버가 다시 읽는다", func(t *testing.T) {
		// 파일이 생겼다는 것과 서버가 스캔해 돌려준다는 것은 다른 사실이다.
		// 목록은 노트 폴더를 스캔한다 (메타데이터만 DB에 두고 원본은 파일).
		list := env.client.get("/api/v1/notes?bucketId=" + st.bucketID)
		list.wantStatus(t, http.StatusOK, "노트 목록")

		items := list.Arr(t, "items")
		if len(items) == 0 {
			t.Fatal("노트 목록이 비어 있음 — 조립 경로 노트 폴더를 스캔하지 않음")
		}
		if got := str(t, items[0], "bucketId"); got != st.bucketID {
			t.Errorf("노트 버킷 = %q, 기대 %q", got, st.bucketID)
		}
	})
}
