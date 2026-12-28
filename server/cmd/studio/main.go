// Package main은 지식 스튜디오 API 서버 엔트리포인트다.
// 규격: 기술 스택 v0.4 — Go + Chi (확정 T-5)
// 라우트: API 명세 §4 (72종) + §5 인증 (5종) = 77종
//
// 지시 53 T1: 라우터·핸들러·의존성 조립은 assembly.go의 buildApp으로 빼냈다.
// 이 파일은 환경변수를 읽고 프로세스를 띄우는 일만 한다 — 조립 자체는
// buildApp이 하며, 조립 경로 통합 테스트(e2e_flow_test.go)가 같은 함수를 부른다.
package main

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/hostguard"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// 버전은 빌드 시 ldflags로 삽입한다.
var version = "dev"

// notesDir은 노트 저장 폴더 경로다 (지시 48 K3 — 여러 곳에 흩어져 있던 값을 한 곳으로 모은다).
// 값은 기존과 동일하게 유지한다: 서버 실행 폴더 기준 상대 경로라,
// 다른 작업 폴더에서 서버를 띄우면 노트·원본을 못 찾는다 (API 명세 §10 L10).
// 조립(assembly.go)의 기본값으로도 쓰인다.
const notesDir = "ws-local/notes"

func main() {
	log := logging.New()
	log.Info("서버 시작")

	// DB 연결 풀
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL())
	if err != nil {
		log.Error("DB 연결 실패", err)
		os.Exit(1)
	}
	defer pool.Close()

	if err := pool.Ping(ctx); err != nil {
		log.Error("DB Ping 실패", err)
		os.Exit(1)
	}
	log.Info("DB 연결 확인")

	// 조립 — 실제 서버 경로 그대로 (지시 53 T1).
	// 경로는 환경변수로 재정의할 수 있다 (지시 56 D-42) — 비어 있으면 기본값.
	roots, err := dataRoots()
	if err != nil {
		log.Error("폴더 경로 환경변수 오류", err)
		os.Exit(2)
	}

	// 지시 63 D-49: 환경변수 읽기는 main.go 한 곳에서만 한다.
	// ALLOWED_HOSTS 형식 오류면 시작을 거부한다 (값은 문구·로그에 싣지 않음).
	extraHosts, err := hostguard.ParseAllowedHosts(os.Getenv("ALLOWED_HOSTS"))
	if err != nil {
		log.Error("환경변수 ALLOWED_HOSTS 형식 오류", err)
		os.Exit(2)
	}

	app, err := buildApp(AppConfig{
		Pool:         pool,
		Log:          log,
		BaseCtx:      ctx,
		Paths:        roots,
		AllowedHosts: extraHosts,
	})
	if err != nil {
		log.Error("조립 실패", err)
		os.Exit(1)
	}
	defer app.Cleanup()

	// 서버 시작 — PORT 환경변수로 재정의 가능 (로컬 개발 포트 충돌 회피)
	// 보안: 127.0.0.1 전용 바인딩 (보안 가이드 43·193행)
	addr := buildAddr(os.Getenv("PORT"))
	srv := &http.Server{
		Addr:         addr,
		Handler:      app.Handler,
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 15 * time.Second,
		IdleTimeout:  60 * time.Second,
	}

	// 우아한 종료
	done := make(chan os.Signal, 1)
	signal.Notify(done, os.Interrupt, syscall.SIGTERM)

	go func() {
		log.Info("서버 리스닝")
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Error("서버 종료", err)
			os.Exit(1)
		}
	}()

	<-done
	log.Info("종료 신호 수신")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Error("우아한 종료 실패", err)
	}

	log.Info("서버 종료 완료")
}

// databaseURL은 환경변수에서 DB 연결 문자열을 읽는다.
// 지시 22: 기본값 없음 — DATABASE_URL이 없으면 종료.
// 접속 문자열을 로그·메시지에 싣지 않는다.
func databaseURL() string {
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		fmt.Fprintln(os.Stderr, "오류: DATABASE_URL 환경변수가 설정되지 않음")
		os.Exit(2)
	}
	return url
}

// buildAddr은 PORT 환경변수에서 리스닝 주소를 조립한다.
// 보안: 항상 127.0.0.1 전용 바인딩 (보안 가이드 43·193행).
func buildAddr(portEnv string) string {
	port := "8080"
	if portEnv != "" {
		port = portEnv
	}
	return "127.0.0.1:" + port
}

// 폴더 경로 환경변수 이름 — 대문자 _ROOT 규칙 (기존 UPLOAD_ROOT·REPO_ROOT와 같은 방식).
// 지시 56 D-42: 값이 비어 있으면 기본값, 절대 경로면 그 값, 상대 경로면 종료.
const (
	envStoresRoot  = "STORES_ROOT"
	envNotesRoot   = "NOTES_ROOT"
	envLinksRoot   = "LINKS_ROOT"
	envBackupsRoot = "BACKUPS_ROOT"
)

// resolveRootEnv는 폴더 경로 환경변수 하나를 판정한다 (지시 56 D-42, 순수 함수).
//   - 빈 값 → fallback (동작 변화 없음)
//   - 절대 경로 → 그 값
//   - 상대 경로 → 오류
//
// 오류 문구에 환경변수 값을 싣지 않는다 — 경로에는 사용자 폴더 이름이 들어가므로
// 서버 정보다. 이름만 말한다.
func resolveRootEnv(name, value, fallback string) (string, error) {
	if value == "" {
		return fallback, nil
	}
	if !filepath.IsAbs(value) {
		return "", fmt.Errorf("환경변수 %s 은 절대 경로여야 한다", name)
	}
	return value, nil
}

// dataRoots는 폴더 경로 환경변수를 읽어 조립에 넘길 경로를 만든다.
// 지시 56 D-42: 환경변수 읽기는 이 파일 한 곳에서만 한다.
// 상대 경로가 하나라도 있으면 오류를 돌려준다 (값 자체는 싣지 않는다).
func dataRoots() (AppPaths, error) {
	def := defaultPaths()
	out := AppPaths{}

	stores, err := resolveRootEnv(envStoresRoot, os.Getenv(envStoresRoot), def.StoresDir)
	if err != nil {
		return out, err
	}
	out.StoresDir = stores

	notes, err := resolveRootEnv(envNotesRoot, os.Getenv(envNotesRoot), def.NotesDir)
	if err != nil {
		return out, err
	}
	out.NotesDir = notes

	links, err := resolveRootEnv(envLinksRoot, os.Getenv(envLinksRoot), def.LinksDir)
	if err != nil {
		return out, err
	}
	out.LinksDir = links

	// 업로드는 이미 UPLOAD_ROOT로 동작한다 (ingesthandler.DefaultUploadRoot) — 중복 읽지 않는다.
	out.UploadsDir = def.UploadsDir

	backups, err := resolveRootEnv(envBackupsRoot, os.Getenv(envBackupsRoot), def.BackupRoot)
	if err != nil {
		return out, err
	}
	out.BackupRoot = backups

	// RelateBin은 폴더가 아니라 실행 파일이라 이 규칙에 넣지 않는다.
	out.RelateBin = def.RelateBin

	return out, nil
}
