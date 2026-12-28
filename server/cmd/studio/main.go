// Package main은 지식 스튜디오 API 서버 엔트리포인트다.
// 규격: 기술 스택 v0.4 — Go + Chi (확정 T-5)
// 라우트: API 명세 §4 (72종) + §5 인증 (5종) = 77종
package main

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/authhandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/authmw"
	"github.com/yaioyaio/knowledge-studio/server/internal/authstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/backuphandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/backupstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/buckethandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/bucketstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/graphhandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/graphstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/ingesthandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/ingestrunner"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/migrationhandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/notehandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/ntfhandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/ntfstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/openapi"
	"github.com/yaioyaio/knowledge-studio/server/internal/problem"
	"github.com/yaioyaio/knowledge-studio/server/internal/reporthandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/reviewhandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/reviewstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/settinghandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/sourcefile"
	"github.com/yaioyaio/knowledge-studio/server/internal/storehandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/storesvc"
	"github.com/yaioyaio/knowledge-studio/server/internal/taghandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/tagtrigger"
	"github.com/yaioyaio/knowledge-studio/server/internal/wikihandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/wikitrigger"
	"github.com/yaioyaio/knowledge-studio/server/internal/workspacehandler"
)

// 버전은 빌드 시 ldflags로 삽입한다.
var version = "dev"

// notesDir은 노트 저장 폴더 경로다 (지시 48 K3 — 여러 곳에 흩어져 있던 값을 한 곳으로 모은다).
// 값은 기존과 동일하게 유지한다: 서버 실행 폴더 기준 상대 경로라,
// 다른 작업 폴더에서 서버를 띄우면 노트·원본을 못 찾는다 (API 명세 §10 L10).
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

	// 라우터 구성
	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Use(middleware.RequestID)
	r.Use(requestLogging(log))

	authStore := authstore.New(pool)

	// 위키 자동 재생성 트리거 변수 — 라우트 블록 안에서 초기화 (지시 12-B)
	var wikiTrigger *wikitrigger.Trigger

	// 전역 인증 미들웨어 — 인증 라우트와 헬스체크 외 전부 세션 필요
	// (보안 가이드: API 명세 §5 인증 세션 필요)
	r.Use(authmw.New(sessionValidator{store: authStore}))

	// 소비 계층 스토어 — 워크스페이스·그래프·버킷 핸들러가 공유
	graphStores := graphstore.NewStoreManager("stores", 0)

	r.Route("/api/v1", func(api chi.Router) {
		// 인증 라우트 (API 명세 §5)
		auth := authhandler.New(authStore, log)

		api.Route("/auth", func(a chi.Router) {
			a.Post("/setup", auth.Setup)             // 최초 1회
			a.Post("/login", auth.Login)             // 로그인
			a.Post("/logout", auth.Logout)           // 로그아웃
			a.Get("/session", auth.CurrentSession)   // 현재 세션
			a.Post("/password", auth.ChangePassword) // 비밀번호 변경
		})

		// 워크스페이스 라우트 (API 명세 §4.1)
		ws := workspacehandler.New(pool, log, graphStores)

		api.Route("/workspace", func(wsp chi.Router) {
			wsp.Get("/", ws.Get)
			wsp.Get("/integration-mode", ws.GetIntegrationMode)
			wsp.Put("/integration-mode", ws.UpdateIntegrationMode)
			wsp.Get("/stats", ws.Stats)
			wsp.Patch("/", ws.Update)
		})

		// 마이그레이션 라우트 (API 명세 §4.7)
		migStore := backupstore.New(pool) // 스냅샷 백업 실행기 — 마이그레이션과 백업이 공유
		mig := migrationhandler.New(pool, log, migStore)

		// 지시 26 D-7: 알림 발행 연결 — ntfStore를 Notifier로 사용.
		// 지시 26 D-9: 보관 기간은 설정의 notifications.retentionDays(기본 30)를 읽어 사용.
		ntfStore := ntfstore.New(pool)
		var retentionDays int
		_ = pool.QueryRow(context.Background(),
			"SELECT value FROM setting WHERE key = 'notificationsRetentionDays'").Scan(&retentionDays)
		if retentionDays <= 0 {
			retentionDays = 30
		}

		// 지시 32 D-25: 마이그레이션 실행기 조립 — 서버 수명 컨텍스트, 동시 1건.
		// 지시 32 D-23 ⑥: 알림은 ntfStore를 Notifier로 사용.
		migExec := migrationhandler.NewExecutor(migrationhandler.ExecutorConfig{
			Pool:      pool,
			Log:       log,
			Graph:     &migrationGraphAdapter{mgr: graphStores},
			Backups:   migStore,
			Restorer:  migStore,
			Creator:   &migrationCreatorAdapter{pool: pool, graphStores: graphStores},
			Notifier:  ntfStore,
			Retention: retentionDays,
			StoreDir:  "stores",
			Scope: backupstore.Scope{
				BackupRoot: "backups",
				StoresDir:  "stores",
				NotesDir:   notesDir,
				UploadsDir: ingesthandler.DefaultUploadRoot(),
				LinksDir:   "ws-local/links",
			},
			BaseCtx: ctx,
		})
		mig.SetExecutor(migExec)
		defer migExec.Shutdown()
		// 지시 32 D-25: 서버 시작 시 running 잔존 행을 failed로 정리.
		if err := migExec.CleanupInterrupted(ctx); err != nil {
			log.Error("마이그레이션 재시작 정리 실패", err)
		}
		// 지시 32 D-22: 워크스페이스 핸들러의 물리적 통합을 같은 실행기에 위임.
		ws.SetMigrator(mig)

		api.Route("/migration", func(mg chi.Router) {
			mg.Post("/physical", mig.Physical)
			mg.Post("/restore-logical", mig.RestoreLogical)
			mg.Get("/snapshots", mig.Snapshots)
			mg.Get("/{migrationId}", mig.Get)
		})

		// OpenAPI 문서 (인증 세션 필요 — §6.2)
		api.Get("/openapi.json", openapi.Handler)

		// 소비 계층 라우트 (API 명세 §4.3~4.4) — 착수 4단계
		bucketStore := bucketstore.New(pool)
		bucketSvc := newBucketServiceAdapter(bucketStore)
		graph := graphhandler.New(graphStores, log, bucketSvc, nil) // 위키 트리거는 아래에서 주입
		// 지시 44 D-37: 원문 확장 컨텍스트 — 노트 저장 폴더·업로드 루트에서 원본을 읽는다.
		// 경로는 요청 인자가 아니라 조립 시점의 고정 루트로만 정한다.
		graph.SetSourceReader(sourcefile.NewReader(notesDir, ingesthandler.DefaultUploadRoot()))
		// 지시 32 D-26: 검색 시 진행 중 마이그레이션 확인 — meta.transitioning.
		graph.SetMigrationStatus(mig)

		api.Get("/search", graph.Search)
		api.Post("/search", graph.SearchComplex)
		api.Get("/search/suggest", graph.Suggest)
		api.Get("/nodes/{gid}", graph.GetNode)
		api.Get("/nodes/{gid}/context", graph.GetContext)
		api.Get("/nodes/{gid}/links", graph.GetLinks)
		api.Post("/nodes/{gid}/links", graph.CreateLink)
		api.Get("/nodes/{gid}/backlinks", graph.GetBacklinks)
		api.Get("/graph/neighbors", graph.GetNeighbors)
		api.Get("/graph/explore", graph.Explore)

		// 리포트 라우트 (API 명세 §4.4) — 그래프 리포트 데이터
		report := reporthandler.New(pool, log, graphStores)

		api.Get("/graph/report", report.Report)
		// 코드 심볼 라우트 (API 명세 §4.4 — R-VIS-4)
		api.Get("/code/symbols/{gid}/calls", graph.SymbolCalls)
		api.Get("/code/symbols/{gid}/impact", graph.SymbolImpact)
		api.Get("/graph/communities", graph.Communities)

		// 위키 라우트 (API 명세 §4.4) — 페이지 목록·본문 조회
		wiki := wikihandler.New(pool, log, graphStores)

		api.Route("/wiki", func(wk chi.Router) {
			wk.Get("/pages", wiki.ListPages)
			wk.Get("/pages/{slug}", wiki.GetPage)
			wk.Post("/generate", wiki.Generate)
		})

		// 위키 자동 재생성 트리거 (지시 12-B) — 서버 수명 컨텍스트 사용
		wikiTrigger = wikitrigger.New(wiki, log, ctx)
		graph.SetWikiTrigger(wikiTrigger)

		// 스토어 관리 라우트 (API 명세 §4.8) — 착수 6단계
		storeSvc := storesvc.New(pool, "stores", "relate")
		store := storehandler.New(storeSvc, log)

		// 지시 23 B2: 버킷 생성 시 스토어도 함께 생성 — 같은 함수를 쓴다
		storePathFn := func(bucketID string) string {
			return graphStores.StorePath(bucketID)
		}
		bucketHandler := buckethandler.New(pool, log, graphStores)
		bucketHandler.StoreCreator = storeSvc
		bucketHandler.StorePathFn = storePathFn
		// 지시 51 D-40: 완전 삭제 보관 이동 경로·알림 — 한계 L8 해소.
		bucketHandler.StoreDir = "stores"
		bucketHandler.LinksDir = "ws-local/links"
		bucketHandler.PurgeNotifier = ntfStore
		bucketHandler.RetentionDays = retentionDays

		// 태그 라우트 (API 명세 §4.9) — 인제스트·검수 핸들러보다 먼저 생성해
		// 태그 재계산 트리거를 두 핸들러에 주입한다 (지시 28 D-15).
		tagHandler := taghandler.New(pool, log)
		// 지시 28: 태그 재계산에 그래프 스토어 주입 — 노드 속성 조회용.
		tagHandler.SetGraphStore(graphStores)

		// 지시 28 D-15: 태그 재계산 트리거 — 인제스트 커밋·검수 판정 성공 뒤에 요청.
		// wikitrigger와 같은 방식의 비동기·중복 합치기 (전역 1건).
		// 핸들러의 RecalculateAll은 결과를 반환하지만 트리거에서는 무시한다.
		tagTrigger := tagtrigger.New(func(c context.Context) error {
			_, err := tagHandler.RecalculateAll(c)
			return err
		}, log, ctx)

		// 지시 30 D-18: 규칙 생성·수정·삭제 성공 뒤에도 같은 트리거로 재계산을 요청한다.
		tagHandler.SetRecalcRequester(tagTrigger)

		// 지시 31 D-21: 스토어 재구축 — 그래프 작업기와 트리거를 주입한다.
		// 재구축이 끝나면 위키 트리거·태그 재계산을 요청한다.
		store.SetPool(pool)
		store.SetGraphRebuilder(&graphRebuilderAdapter{mgr: graphStores})
		store.SetWikiTrigger(wikiTrigger)
		store.SetTagTrigger(tagTrigger)

		ingestHandler := ingesthandler.New(pool, log)
		ingestHandler.SetWikiTrigger(wikiTrigger)
		ingestHandler.SetTagTrigger(tagTrigger)
		ingestHandler.SetGraphWriter(&graphWriterAdapter{mgr: graphStores})
		ingestHandler.SetStoreLoader(ingesthandler.NewStoreLoaderAdapter(storeSvc, "stores", storePathFn))

		// 지시 22: 워커 실행기 조립 — 잡 생성 시 Runner.Start 호출.
		// 지시 23 A2: 서버 수명 컨텍스트에서 파생 — 서버 종료 시 자식 워커도 끝난다.
		// 지시 26 D-7 N2: 실행기에 Notifier 주입 — 인제스트 실패 알림 발행.
		// ntfStore·retentionDays는 마이그레이션 조립 위에서 이미 정의됨.
		runnerPool := ingestrunner.NewPGPool(pool)
		ingestRunner := ingestrunner.NewExecRunner(ingestrunner.Config{
			PythonBin: os.Getenv("INGEST_PYTHON"),
			WorkerDir: os.Getenv("INGEST_DIR"),
			Pool:      runnerPool,
			Log:       log,
			BaseCtx:   ctx,
			Notifier:  ntfStore,
			Retention: retentionDays,
		})
		ingestHandler.SetRunner(ingestRunner)
		defer ingestRunner.Shutdown()

		// 인제스트 핸들러에 Notifier 주입 (지시 26 D-7 N1, N4)
		ingestHandler.SetNotifier(ntfStore)
		ingestHandler.SetRetentionDays(retentionDays)

		api.Route("/stores", func(s chi.Router) {
			s.Get("/", store.List)
			s.Get("/{bucketId}", store.Get)
			s.Post("/rebuild", store.Rebuild)
			s.Post("/{bucketId}/start", store.Start)
			s.Post("/{bucketId}/stop", store.Stop)
			s.Post("/{bucketId}/restart", store.Restart)
		})

		api.Route("/buckets", func(bk chi.Router) {
			bk.Get("/", bucketHandler.List)
			bk.Post("/", bucketHandler.Create)
			bk.Patch("/{bucketId}", bucketHandler.Update)
			bk.Delete("/{bucketId}", bucketHandler.Archive)
			bk.Post("/{bucketId}/restore", bucketHandler.Restore)
			bk.Delete("/{bucketId}/purge", bucketHandler.Purge)
			// 버킷별 인제스트 상태 (화면 05)
			bk.Get("/{bucketId}/ingest/status", ingestHandler.BucketStatus)
			// 버킷별 저장소 연결·문서 업로드 (§4.5)
			bk.Post("/{bucketId}/ingest/repos", ingestHandler.ConnectRepo)
			bk.Post("/{bucketId}/ingest/documents", ingestHandler.UploadDocument)
			// 버킷 통계 (화면 02·03 대시보드)
			bk.Get("/{bucketId}/stats", bucketHandler.Stats)
		})

		// 인제스트 라우트 (API 명세 §4.5) — 상태 조회/취소 + 미리보기/커밋 (실행은 워커)
		api.Route("/ingest", func(ig chi.Router) {
			ig.Get("/jobs/{jobId}", ingestHandler.GetJob)
			ig.Delete("/jobs/{jobId}", ingestHandler.CancelJob)
			ig.Post("/jobs/{jobId}/preview", ingestHandler.PreviewJob)
			ig.Post("/jobs/{jobId}/commit", ingestHandler.CommitJob)
			ig.Post("/repositories", ingestHandler.DisconnectRepo)
		})

		// 알림 라우트 (API 명세 §4.9)
		ntf := ntfhandler.New(ntfStore, log)

		// 지시 26 D-7: 알림 발행 연결 — ntfStore를 Notifier로 사용.
		// 인제스트 핸들러와 실행기에는 이미 위에서 주입함.

		api.Route("/notifications", func(n chi.Router) {
			n.Get("/", ntf.List)
			n.Get("/unread-count", ntf.UnreadCount)
			n.Post("/{id}/read", ntf.MarkRead)
			n.Post("/read-all", ntf.MarkAllRead)
			n.Post("/rebuild", ntf.Rebuild)
			n.Delete("/purge", ntf.Purge)
		})

		// 검수 큐 라우트 (API 명세 §4.6)
		reviewStore := reviewstore.New(pool)
		review := reviewhandler.New(reviewStore, log, graphStores, wikiTrigger)
		review.SetTagTrigger(tagTrigger)

		api.Route("/review", func(rv chi.Router) {
			rv.Get("/queue", review.List)
			rv.Get("/queue/stats", review.Stats)
			rv.Post("/items/{gid}/approve", review.Approve)
			rv.Post("/items/{gid}/reject", review.Reject)
			rv.Post("/items/{gid}/edit", review.Edit)
		})

		// 태그 라우트 (API 명세 §4.9) — 핸들러·트리거는 위에서 생성 (지시 28 D-15).
		// 규칙 관리 라우트는 /tags/{tagId} 와 모호하지 않도록 앞에 둔다 (지시 30 D-18).
		api.Route("/tags", func(tg chi.Router) {
			tg.Get("/", tagHandler.List)
			tg.Post("/", tagHandler.Create)
			tg.Post("/bulk", tagHandler.Bulk)
			tg.Post("/recalculate", tagHandler.Recalculate)
			tg.Route("/rules", func(rl chi.Router) {
				rl.Get("/", tagHandler.ListRules)
				rl.Post("/", tagHandler.CreateRule)
				rl.Patch("/{ruleId}", tagHandler.UpdateRule)
				rl.Delete("/{ruleId}", tagHandler.DeleteRule)
			})
			tg.Patch("/{tagId}", tagHandler.Update)
			tg.Delete("/{tagId}", tagHandler.Delete)
		})

		// 노트 라우트 (API 명세 §4.11) — 마크다운 원본 (P1)
		noteHandler := notehandler.New(pool, log, notesDir)
		_ = noteHandler.EnsureDir()

		api.Route("/notes", func(nt chi.Router) {
			nt.Get("/", noteHandler.List)
			nt.Post("/", noteHandler.Create)
			nt.Get("/{noteId}", noteHandler.Get)
			nt.Put("/{noteId}", noteHandler.Save)
			nt.Post("/{noteId}/reindex", noteHandler.Reindex)
		})

		// 설정 라우트 (API 명세 §4.10)
		setting := settinghandler.New(pool, log)

		api.Route("/settings", func(s chi.Router) {
			s.Get("/", setting.Get)
			s.Put("/", setting.Update)
			s.Get("/llm-backend", setting.LlmBackendStatus)
			s.Post("/llm-backend/test", setting.LlmBackendTest)
		})

		// 백업 라우트 (API 명세 §4.10)
		backupStore := backupstore.New(pool)
		backup := backuphandler.New(backupStore, pool, log)

		// 지시 26 D-7 N3: 백업 핸들러에 Notifier 주입
		backup.SetNotifier(ntfStore)
		backup.SetRetentionDays(retentionDays)

		// 지시 27: 백업·복원 범위 경로 주입 — 실제 작업 폴더 경로.
		// 노트 루트는 notehandler와 동일(ws-local/notes), 업로드는 ingesthandler와 동일 루트.
		// 지시 36 A4: 링크 기록 파일 루트(graphhandler와 동일 ws-local/links)도 포함.
		backup.SetScope(backupstore.Scope{
			BackupRoot: "backups",
			StoresDir:  "stores",
			NotesDir:   notesDir,
			UploadsDir: ingesthandler.DefaultUploadRoot(),
			LinksDir:   "ws-local/links",
		})
		// 지시 27 항목 5: 복원 뒤 위키 트리거 요청.
		backup.SetWikiTrigger(wikiTrigger)

		api.Route("/backups", func(b chi.Router) {
			b.Get("/", backup.List)
			b.Post("/", backup.Create)
			b.Get("/archives", backup.Archives)
			b.Delete("/{backupId}", backup.Delete)
			b.Post("/{backupId}/restore", backup.Restore)
		})
	})

	// 헬스체크 (인증 불필요)
	r.Get("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	})

	// 서버 시작 — PORT 환경변수로 재정의 가능 (로컬 개발 포트 충돌 회피)
	// 보안: 127.0.0.1 전용 바인딩 (보안 가이드 43·193행)
	addr := buildAddr(os.Getenv("PORT"))
	srv := &http.Server{
		Addr:         addr,
		Handler:      r,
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

	// 위키 자동 재생성 트리거 종료 (지시 12-B 조건 d) — 고루틴 누수 방지
	wikiTrigger.Shutdown()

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

// requestLogging은 요청당 로그 1줄을 남기는 미들웨어다.
// 코딩 규칙 §1.5: 요청 상관 필드 (traceId·req·status·elapsedMs).
func requestLogging(log *logging.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			start := time.Now()
			ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)

			next.ServeHTTP(ww, r)

			requestLog := log.WithRequest(
				middleware.GetReqID(r.Context()),
				r.Method+" "+r.URL.Path,
				ww.Status(),
				time.Since(start),
			)
			requestLog.Info("요청 완료")
		})
	}
}

// problem.New을 초기화할 때 사용 — 컴파일 시 미사용 경고 방지.
var _ = problem.New
var _ = fmt.Sprintf

// bucketServiceAdapter는 bucketstore.Store를 graphhandler.BucketService로 어댑팅한다.
type bucketServiceAdapter struct {
	store *bucketstore.Store
}

func newBucketServiceAdapter(store *bucketstore.Store) *bucketServiceAdapter {
	return &bucketServiceAdapter{store: store}
}

func (a *bucketServiceAdapter) ListBuckets(ctx interface{ Done() <-chan struct{} }) ([]graphhandler.BucketInfo, error) {
	// 컨텍스트 변환 — interface{Done()} → context.Context
	ctx2, ok := ctx.(context.Context)
	if !ok {
		ctx2 = context.Background()
	}
	buckets, err := a.store.ListActive(ctx2)
	if err != nil {
		return nil, err
	}
	infos := make([]graphhandler.BucketInfo, 0, len(buckets))
	for _, b := range buckets {
		infos = append(infos, graphhandler.BucketInfo{
			ID:        b.ID,
			Name:      b.Name,
			SortOrder: b.SortOrder,
		})
	}
	return infos, nil
}

func (a *bucketServiceAdapter) BucketName(bucketID string) string {
	// 이름 조회는 검색 결과 병합 시 사용 — 현재는 ID 그대로
	return bucketID
}

// sessionValidator는 authstore.Store를 authmw.SessionValidator로 어댑팅한다.
type sessionValidator struct {
	store *authstore.Store
}

func (v sessionValidator) ValidateSessionToken(r *http.Request, token string) string {
	return v.store.ValidateToken(r.Context(), token)
}
