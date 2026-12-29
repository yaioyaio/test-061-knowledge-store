// assembly.go는 서버 조립을 main에서 분리한 모듈이다 (지시 53 T1).
//
// 배경 — 지금까지 테스트는 핸들러를 하나씩, 노드를 직접 심어 검증했다.
// 그래서 '테스트는 통과하는데 실제 흐름이 틀린' 결함이 뒤늦게 나왔다
// (v0.68 커밋한 노드 속성 미저장, v0.61 링크 201인데 간선 없음, 원본 읽기 미연결).
// 실제 서버가 조립되는 경로(라우터·핸들러·의존성) 그대로를 프로세스 안에서 띄워
// 사용자 흐름을 처음부터 끝까지 HTTP로 밟는 테스트(e2e_flow_test.go)가 필요하다.
//
// 이 파일의 buildApp은 main.go가 쓰던 조립을 그대로 옮긴 것이다 — 동작을 바꾸지
// 않는다. 다만 경로·실행기 같은 외부 값을 하드코딩 대신 Config로 받는다:
// 실제 작업 폴더(ws-local, stores 등)를 쓰지 않고 임시 폴더를 넘길 수 있어야
// 하고, 워커 실행기를 흐름별로 가짜/실제로 바꾸려면 그 자리가 필요해서다.
// 값이 비어 있으면 기존 기본값을 쓴다 — main은 기본값만 넘기므로 동작이 같다.
package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"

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
	"github.com/yaioyaio/knowledge-studio/server/internal/hostguard"
	"github.com/yaioyaio/knowledge-studio/server/internal/ingesthandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/ingestrunner"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/migrationhandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/notehandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/ntfhandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/ntfstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/openapi"
	"github.com/yaioyaio/knowledge-studio/server/internal/reporthandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/reviewhandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/reviewstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/settinghandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/sourcefile"
	"github.com/yaioyaio/knowledge-studio/server/internal/storehandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/storesvc"
	"github.com/yaioyaio/knowledge-studio/server/internal/taghandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/tagtrigger"
	"github.com/yaioyaio/knowledge-studio/server/internal/ulid"
	"github.com/yaioyaio/knowledge-studio/server/internal/wikihandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/wikitrigger"
	"github.com/yaioyaio/knowledge-studio/server/internal/workspacehandler"
)

// AppPaths는 서버가 읽고 쓰는 폴더 경로다 (지시 53 T1).
// 빈 값이면 기본값을 쓴다 — 기본값은 분리 전 main.go의 하드코딩과 같다.
// 실제 작업 폴더를 쓰지 않으려면 임시 폴더를 전부 채워 넘긴다.
type AppPaths struct {
	// StoresDir — 버킷별 Relate 스토어 파일 루트 (기본 "stores").
	StoresDir string
	// NotesDir — 노트 마크다운 원본 루트 (기본 notesDir = "ws-local/notes").
	NotesDir string
	// LinksDir — 링크 기록 파일 루트 (기본 "ws-local/links").
	LinksDir string
	// UploadsDir — 문서 업로드 루트 (기본 ingesthandler.DefaultUploadRoot()).
	UploadsDir string
	// BackupRoot — 백업 아카이브 루트 (기본 "backups").
	BackupRoot string
	// RelateBin — Relate CLI 실행 파일 (기본 "relate" — PATH에서 찾음).
	RelateBin string
}

// AppConfig는 buildApp이 받는 조립 설정이다.
type AppConfig struct {
	// Pool — DB 연결 풀. 호출자가 만든다 (테스트는 자기 풀을 정리한다).
	Pool *pgxpool.Pool
	// Log — 구조화 로거. nil이면 logging.New().
	Log *logging.Logger
	// BaseCtx — 서버 수명 컨텍스트. 트리거·실행기가 이 컨텍스트에서 파생된다.
	// nil이면 context.Background().
	BaseCtx context.Context
	// Paths — 폴더 경로. 제로값이면 전부 기본값.
	Paths AppPaths
	// Runner — 워커 실행기. nil이면 기본 ExecRunner(환경변수 INGEST_PYTHON·INGEST_DIR)를
	// 만들고 조립이 정리 함수에 종료 처리를 건다. 흐름 A는 가짜 실행기를,
	// 흐름 B는 실제 ExecRunner를 넘긴다.
	Runner ingesthandler.JobRunner
	// WorkerPythonBin / WorkerDir — 기본 실행기에 넘길 워커 경로.
	// 빈 값이면 환경변수 INGEST_PYTHON·INGEST_DIR.
	WorkerPythonBin string
	WorkerDir       string
	// AllowedHosts — 호스트 가드 허용 목록 추가분 (지시 63 D-49).
	// 이미 검증·정규화된 목록을 받는다 — 환경변수 읽기는 main.go가 한다
	// (조립이 직접 읽으면 통합 테스트가 실행 환경에 좌우된다). 비어 있으면 기본 목록만.
	AllowedHosts []string
}

// App은 조립 결과다.
type App struct {
	// Handler — 인증 미들웨어를 포함한 라우터. httptest로 직접 부른다.
	Handler http.Handler
	// Cleanup — 트리거·실행기를 종료한다 (고루틴·자식 프로세스 방지).
	Cleanup func()
	// SetStoreWindow — 조립된 그래프 핸들러의 스토어 조회 창을 주입한다 (지시 124 D-110).
	//
	// 왜 필요한가: 실제 relate 스토어에 창보다 많은 노드를 넣고 HTTP 엔드포인트의
	// 커서를 끝까지 따라 읽는 조립 시험이 창을 작게 주입해야 한다. 핸들러 단위
	// 시험은 이미 SetStoreWindow 가 있지만 그건 라우터를 만들기 전이다.
	// 기본값(5000)을 바꾸지 않는다 — 이 함수를 부를 때만 창이 작아진다.
	SetStoreWindow func(n int)
}

// defaultPaths는 분리 전 main.go의 하드코딩 값이다.
func defaultPaths() AppPaths {
	return AppPaths{
		StoresDir:  "stores",
		NotesDir:   notesDir,
		LinksDir:   "ws-local/links",
		UploadsDir: ingesthandler.DefaultUploadRoot(),
		BackupRoot: "backups",
		RelateBin:  "relate",
	}
}

// orDefault는 값이 비어 있으면 기본값을 돌려준다.
func orDefault(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}

// ensureWorkspace는 워크스페이스 행이 하나도 없으면 한 행을 만든다 (지시 88 D-74).
//
// 왜 서버가 하는가: 설치 절차(문서 D4)는 golang-migrate로 마이그레이션을 적용하는
// 것뿐이고 워크스페이스 행을 만드는 곳은 저장소 전체에서 db/seeds/001_workspace.sql
// 한 곳뿐이다(문서·코드·도구가 참조하지 않는 '개발·테스트 환경 전용' 파일). 즉
// 문서대로 설치한 새 DB에는 워크스페이스 행이 없고, 버킷 생성 등 워크스페이스를
// 읽는 연산이 500이 된다. 서버가 시작 때 스스로 보장하면 설치 절차를 바꾸지 않고
// 기존 설치(행이 이미 있음)에는 아무 영향이 없다.
//
// 동작: 유일 인덱스(workspace_single_row — 행 1개 강제)가 충돌을 막으므로
// 동시에 두 프로세스가 시작해도 한 행만 남는다. 이미 있으면 아무것도 하지 않는다
// (이름·모드 등 기존 값을 건드리지 않는다 — ON CONFLICT DO NOTHING은 대상 생략형).
// 실패하면(DB 오류) 서버 시작을 멈추고 한 줄 JSON 로그를 남긴다(코딩 규칙 §1.5).
func ensureWorkspace(ctx context.Context, pool *pgxpool.Pool, log *logging.Logger) error {
	_, err := pool.Exec(ctx,
		`INSERT INTO workspace (id, name) VALUES ($1, '기본 워크스페이스')
		 ON CONFLICT DO NOTHING`,
		"ws-"+ulid.New())
	if err != nil {
		log.Error("워크스페이스 행 보장 실패", err)
		return err
	}
	return nil
}

// buildApp은 실제 서버 조립 경로를 그대로 만들어 http.Handler와 정리 함수로 돌려준다.
//
// 동작은 분리 전 main.go와 같다: 같은 라우터, 같은 미들웨어(수집기·요청 ID·요청 로그·
// 인증), 같은 의존성 주입 순서. 차이는 외부 값(폴더·실행기)을 인자로 받는 것뿐이다.
func buildApp(cfg AppConfig) (*App, error) {
	log := cfg.Log
	if log == nil {
		log = logging.New()
	}
	ctx := cfg.BaseCtx
	if ctx == nil {
		ctx = context.Background()
	}
	def := defaultPaths()
	paths := cfg.Paths
	storesDir := orDefault(paths.StoresDir, def.StoresDir)
	notesRoot := orDefault(paths.NotesDir, def.NotesDir)
	linksDir := orDefault(paths.LinksDir, def.LinksDir)
	uploadsDir := orDefault(paths.UploadsDir, def.UploadsDir)
	backupRoot := orDefault(paths.BackupRoot, def.BackupRoot)
	relateBin := orDefault(paths.RelateBin, def.RelateBin)

	pool := cfg.Pool
	if pool == nil {
		return nil, errNoPool
	}

	// 지시 88 D-74: 워크스페이스 행 보장 — 마이그레이션만 적용한 새 DB에서는
	// 워크스페이스 행이 없어 버킷 생성 등이 500이 된다. 라우터를 만들기 전에
	// (풀이 준비된 직후) 행이 하나도 없으면 한 행을 만든다. 실패하면 시작을 멈춘다.
	if err := ensureWorkspace(ctx, pool, log); err != nil {
		return nil, err
	}

	// 라우터 구성 — 분리 전과 같은 미들웨어 순서
	r := chi.NewRouter()
	// 지시 124 D-110: 조립된 그래프 핸들러의 조회 창을 시험에 열어주기 위한 참조.
	// 안쪽 블록에서 만든 핸들러를 블록 밖(반환부)까지 들고 나간다 — 제품 동작은
	// 바뀌지 않고, 이 참조를 쓰는 통로(SetStoreWindow)를 호출할 때만 창이 작아진다.
	var graphHandler *graphhandler.Handler
	// 지시 62 D-48: 호스트·Origin 검사 미들웨어를 맨 앞에 건다 (R-AUTH-4).
	// 지시 63 D-49: 기본 허용 목록 + AppConfig.AllowedHosts (환경변수 읽기는 main.go).
	allowedHosts := []string{"localhost", "127.0.0.1", "[::1]"}
	allowedHosts = append(allowedHosts, cfg.AllowedHosts...)
	r.Use(hostguard.Middleware(allowedHosts, log))
	r.Use(middleware.Recoverer)
	r.Use(middleware.RequestID)
	r.Use(requestLogging(log))

	authStore := authstore.New(pool)

	// 위키 자동 재생성 트리거 변수 — 라우트 블록 안에서 초기화 (지시 12-B)
	var wikiTrigger *wikitrigger.Trigger

	// 마이그레이션 실행기·워커 실행기는 라우트 블록 안에서 만들어지고
	// 정리 목록에 들어간다 — 블록 밖에서 참조해야 하므로 미리 선언한다.
	var migExec *migrationhandler.Executor
	var runner ingesthandler.JobRunner
	ownsRunner := cfg.Runner == nil

	// 전역 인증 미들웨어 — 인증 라우트와 헬스체크 외 전부 세션 필요
	// (보안 가이드: API 명세 §5 인증 세션 필요)
	r.Use(authmw.New(sessionValidator{store: authStore}))

	// 소비 계층 스토어 — 워크스페이스·그래프·버킷 핸들러가 공유
	graphStores := graphstore.NewStoreManager(storesDir, 0)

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
		migStore.SetLogger(log)           // 지시 122: 해시 없는 이전 백업 경고를 남긴다
		mig := migrationhandler.New(pool, log, migStore)

		// 지시 26 D-7: 알림 발행 연결 — ntfStore를 Notifier로 사용.
		// 지시 26 D-9: 보관 기간은 설정의 notifications.retentionDays(기본 30)를 읽어 사용.
		ntfStore := ntfstore.New(pool)
		var retentionDays int
		_ = pool.QueryRow(ctx,
			"SELECT value FROM setting WHERE key = 'notificationsRetentionDays'").Scan(&retentionDays)
		if retentionDays <= 0 {
			retentionDays = 30
		}

		// 지시 32 D-25: 마이그레이션 실행기 조립 — 서버 수명 컨텍스트, 동시 1건.
		// 지시 32 D-23 ⑥: 알림은 ntfStore를 Notifier로 사용.
		migExec = migrationhandler.NewExecutor(migrationhandler.ExecutorConfig{
			Pool:      pool,
			Log:       log,
			Graph:     &migrationGraphAdapter{mgr: graphStores},
			Backups:   migStore,
			Restorer:  migStore,
			Creator:   &migrationCreatorAdapter{pool: pool, graphStores: graphStores},
			Notifier:  ntfStore,
			Retention: retentionDays,
			StoreDir:  storesDir,
			Scope: backupstore.Scope{
				BackupRoot: backupRoot,
				StoresDir:  storesDir,
				NotesDir:   notesRoot,
				UploadsDir: uploadsDir,
				LinksDir:   linksDir,
			},
			BaseCtx: ctx,
		})
		mig.SetExecutor(migExec)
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
		graphHandler = graph                                        // 지시 124: 조회 창 주입 통로용
		// 지시 44 D-37: 원문 확장 컨텍스트 — 노트 저장 폴더·업로드 루트에서 원본을 읽는다.
		// 경로는 요청 인자가 아니라 조립 시점의 고정 루트로만 정한다.
		graph.SetSourceReader(sourcefile.NewReader(notesRoot, uploadsDir))
		// 지시 53 결함 수정: 링크 기록 루트를 조립 값으로 주입한다.
		// 예전 코드는 핸들러 안 상수만 봐서 주입한 루트와 무관하게 기본 폴더에 썼다.
		graph.SetLinksDir(linksDir)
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
		storeSvc := storesvc.New(pool, storesDir, relateBin)
		store := storehandler.New(storeSvc, log)

		// 지시 23 B2: 버킷 생성 시 스토어도 함께 생성 — 같은 함수를 쓴다
		storePathFn := func(bucketID string) string {
			return graphStores.StorePath(bucketID)
		}
		bucketHandler := buckethandler.New(pool, log, graphStores)
		bucketHandler.StoreCreator = storeSvc
		bucketHandler.StorePathFn = storePathFn
		// 지시 51 D-40: 완전 삭제 보관 이동 경로·알림 — 한계 L8 해소.
		bucketHandler.StoreDir = storesDir
		bucketHandler.LinksDir = linksDir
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
		// 지시 53 결함 수정: 재구축이 읽는 링크 기록 루트를 조립 값으로 주입한다.
		// 이 세트가 빠져 있어서 재구축은 항상 기본 폴더("ws-local/links")의 링크 파일을
		// 봤다 — 다른 루트를 쓰는 서버에서는 재구축 뒤 수동 링크가 사라진 것처럼 봤을 것이다.
		store.SetLinksDir(linksDir)

		ingestHandler := ingesthandler.New(pool, log)
		ingestHandler.SetWikiTrigger(wikiTrigger)
		ingestHandler.SetTagTrigger(tagTrigger)
		ingestHandler.SetGraphWriter(&graphWriterAdapter{mgr: graphStores})
		ingestHandler.SetStoreLoader(ingesthandler.NewStoreLoaderAdapter(storeSvc, storesDir, storePathFn))
		// 업로드 루트는 Config로 받는다 (지시 53 T1) — 기본값이면 환경변수 기반 기본 루트.
		ingestHandler.SetUploadRoot(uploadsDir)

		// 지시 22: 워커 실행기 조립 — 잡 생성 시 Runner.Start 호출.
		// 지시 23 A2: 서버 수명 컨텍스트에서 파생 — 서버 종료 시 자식 워커도 끝난다.
		// 지시 26 D-7 N2: 실행기에 Notifier 주입 — 인제스트 실패 알림 발행.
		// ntfStore·retentionDays는 마이그레이션 조립 위에서 이미 정의됨.
		ownsRunner = cfg.Runner == nil
		runner = cfg.Runner
		if ownsRunner {
			pythonBin := cfg.WorkerPythonBin
			if pythonBin == "" {
				pythonBin = os.Getenv("INGEST_PYTHON")
			}
			workerDir := cfg.WorkerDir
			if workerDir == "" {
				workerDir = os.Getenv("INGEST_DIR")
			}
			runnerPool := ingestrunner.NewPGPool(pool)
			// 지시 58 D-44: 서버가 실제로 쓰는 노트 루트를 절대 경로로 실행기에 주입한다.
			// 서버 기본값은 실행 폴더 기준이라 워커 기본값(저장소 루트 기준)과 달랐다 —
			// 노트 재색인이 다른 폴더를 보는 결함이 있었다. 업로드 루트 주입과 같은 자리.
			absNotesRoot := notesRoot
			if abs, err := filepath.Abs(notesRoot); err == nil {
				absNotesRoot = abs
			}
			runner = ingestrunner.NewExecRunner(ingestrunner.Config{
				PythonBin: pythonBin,
				WorkerDir: workerDir,
				Pool:      runnerPool,
				Log:       log,
				BaseCtx:   ctx,
				Notifier:  ntfStore,
				Retention: retentionDays,
				NotesRoot: absNotesRoot,
			})
		}
		// 지시 115 D-101: 인제스트 잡·백업의 끊긴 행을 기동 때 정리한다
		// (실행기가 만든 뒤 — 위 마이그레이션 정리(D-25)와 같은 자리에서 부른다).
		// 실행기는 워커가 끝났을 때와 시간 초과 때만 상태를 고쳐서, 서버가 워커
		// 실행 도중 죽으면 행이 running·queued로 영원히 남았다. 실패하면 에러
		// 로그 한 줄만 남기고 기동을 계속한다 (결정 4). 건수는 info 로그 한 줄 —
		// 잡 내용·경로는 싣지 않는다 (결정 4).
		// 단일 서버 프로세스 전제 (결정 5) — 다른 프로세스가 같은 DB에서 잡을
		// 돌리고 있을 경우는 다루지 않는다 (API 명세 §3.1 단일 사용자 서버형).
		if ownsRunner {
			if execRunner, ok := runner.(*ingestrunner.ExecRunner); ok {
				cleanup, cerr := execRunner.CleanupInterrupted(ctx)
				if cerr != nil {
					log.Error("인제스트·백업 재시작 정리 실패", cerr)
				} else {
					log.Info(fmt.Sprintf(
						"재시작 정리: 인제스트 잡 %d건, 백업 %d건, 알림 %d건",
						cleanup.JobsChanged, cleanup.BackupsChanged, cleanup.Notified))
				}
			}
		}
		ingestHandler.SetRunner(runner)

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
		noteHandler := notehandler.New(pool, log, notesRoot)
		_ = noteHandler.EnsureDir()
		// 지시 59 D-45: 재색인 잡을 만든 뒤 워커를 바로 띄운다 — 문서 업로드
		// (위 385행)와 같은 실행기를 노트 핸들러에도 준다. 이 연결이 없어서
		// 재색인 잡은 실제로는 queued 로 영원히 남는 결함이 있었다.
		noteHandler.SetRunner(runner)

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
		backupStore.SetLogger(log) // 지시 122: 해시 없는 이전 백업 경고를 남긴다
		// 지시 89: 백업 스토어에도 백업 루트를 주입한다 — 삭제 시 폴더를 지울 때
		// 이 경로를 쓰므로 Scope와 같은 값을 줘야 임시 폴더에서 삭제된다.
		backupStore.SetBackupRoot(backupRoot)
		backup := backuphandler.New(backupStore, pool, log)

		// 지시 26 D-7 N3: 백업 핸들러에 Notifier 주입
		backup.SetNotifier(ntfStore)
		backup.SetRetentionDays(retentionDays)

		// 지시 27: 백업·복원 범위 경로 주입 — 실제 작업 폴더 경로.
		// 노트 루트는 notehandler와 동일, 업로드는 ingesthandler와 동일 루트.
		// 지시 36 A4: 링크 기록 파일 루트(graphhandler와 동일)도 포함.
		backup.SetScope(backupstore.Scope{
			BackupRoot: backupRoot,
			StoresDir:  storesDir,
			NotesDir:   notesRoot,
			UploadsDir: uploadsDir,
			LinksDir:   linksDir,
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

	// 정리 함수 — 트리거·실행기를 종료한다 (고루틴·자식 프로세스 방지).
	// 넘겨받은 실행기는 호출자가 만든 것이므로 여기서 종료하지 않는다.
	var shutdowns []func()
	shutdowns = append(shutdowns, migExec.Shutdown)
	if wikiTrigger != nil {
		shutdowns = append(shutdowns, wikiTrigger.Shutdown)
	}
	if ownsRunner {
		if execRunner, ok := runner.(*ingestrunner.ExecRunner); ok {
			er := execRunner
			shutdowns = append(shutdowns, er.Shutdown)
		}
	}

	return &App{
		Handler: r,
		Cleanup: func() {
			for i := len(shutdowns) - 1; i >= 0; i-- {
				shutdowns[i]()
			}
		},
		// 지시 124 D-110: 조립된 그래프 핸들러의 조회 창을 주입하는 통로.
		// 핸들러가 nil 이 아니라는 보장이 없으므로 부를 때 확인한다.
		SetStoreWindow: func(n int) {
			if graphHandler != nil {
				graphHandler.SetStoreWindow(n)
			}
		},
	}, nil
}

// errNoPool은 풀이 없을 때 낸다.
var errNoPool = errors.New("DB 연결 풀이 설정되지 않음")
