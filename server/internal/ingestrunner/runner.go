// Package ingestrunner는 인제스트 워커 실행기다 (지시 22).
// 잡 구동형 (확정 T-6) — Go 서버가 os/exec로 워커를 띄운다.
//
// 설정: 환경변수 INGEST_PYTHON(인터프리터 경로), INGEST_DIR(워커 폴더).
// 둘 중 하나라도 없으면 비활성 — Start는 잡을 failed로 만든다.
package ingestrunner

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sync"
	"time"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
	"github.com/yaioyaio/knowledge-studio/server/internal/ntfevent"
)

// Runner는 인제스트 워커 실행 인터페이스다.
type Runner interface {
	// Start는 잡을 시작한다. 비활성 상태면 잡을 failed로 만든다.
	Start(jobID string)
}

// ULID 형식 — job- + 크록포드 26자.
var ulidPattern = regexp.MustCompile(`^job-[0-9A-HJKMNPQRSTVWXYZ]{26}$`)

// ExecRunner는 실제 워커 프로세스를 실행한다.
type ExecRunner struct {
	pythonBin string // INGEST_PYTHON
	workerDir string // INGEST_DIR
	pool      JobStatePool
	log       *logging.Logger
	baseCtx   context.Context // 서버 수명 컨텍스트 (지시 23 A2) — 취소되면 자식 종료
	notifier  Notifier        // 알림 발행 (지시 26 D-7 N2) — nil이면 발행 안 함
	retention int             // 알림 보관 기간 (일) — 설정에서 주입 (지시 26 D-9)
	// notesRoot — 서버가 실제로 쓰는 노트 루트 (절대 경로). 지시 58 D-44:
	// 워커에 NOTES_ROOT로 항상 넘긴다. 비어 있으면 서버 환경변수를 통과시킨다.
	notesRoot string

	// dbSchema — 워커가 접속 직후 search_path를 고정할 스키마 (지시 99 D-85).
	// 비어 있으면 이 환경변수를 넘기지 않는다 (워커 기본 동작).
	dbSchema string

	sem       chan struct{} // 동시 실행 1개 세마포어
	wg        sync.WaitGroup
	timeout   time.Duration // 잡당 제한 시간 (기본 30분)
	shutdownC chan struct{}
	once      sync.Once
}

// JobStatePool은 잡 상태를 변경하는 인터페이스다.
type JobStatePool interface {
	// MarkFailed는 잡을 failed로 만든다.
	MarkFailed(ctx context.Context, jobID, errorDetail string) error
	// GetState는 잡 상태를 반환한다.
	GetState(ctx context.Context, jobID string) (string, error)
}

// Notifier는 알림 발행 인터페이스다 (지시 26 D-7 N2).
// 구현체: ntfstore.Store의 Publish.
type Notifier interface {
	Publish(ctx context.Context, eventKey, level, title string, body, targetScreen *string, targetParams []byte, retentionDays int) error
}

// Config는 ExecRunner 설정이다.
type Config struct {
	PythonBin string
	WorkerDir string
	Pool      JobStatePool
	Log       *logging.Logger
	Timeout   time.Duration   // 기본 30분
	BaseCtx   context.Context // 서버 수명 컨텍스트 (지시 23 A2) — nil이면 Background
	Notifier  Notifier        // 알림 발행 (지시 26 D-7 N2) — nil이면 발행 안 함
	Retention int             // 알림 보관 기간 (일) (지시 26 D-9)
	// NotesRoot — 서버가 쓰는 노트 루트 (지시 58 D-44). 조립이 절대 경로로 주입한다.
	// 값이 있으면 워커 환경에 NOTES_ROOT로 넘기고, 없으면 서버 환경변수를 통과시킨다.
	NotesRoot string
	// DBSchema — 워커가 접속한 뒤 search_path를 고정할 스키마 이름 (지시 99 D-85).
	// 값이 있으면 워커 환경에 STUDIO_DB_SCHEMA로 넘긴다. 없으면 워커는 지금과
	// 완전히 같이 동작한다(접속 기본 스키마 사용) — 운영 동작을 바꾸지 않는다.
	//
	// 왜 환경변수인가: 워커는 자식 프로세스라 부모의 DB 풀을 물려받을 수 없다.
	// 접속 문자열을 파싱·변형·출력하지 않고 스키마 이름만 넘기는 것이 가장 좁은 통로다.
	DBSchema string
}

// NewExecRunner는 ExecRunner를 생성한다.
// 환경변수가 없으면 비활성 상태가 된다.
func NewExecRunner(cfg Config) *ExecRunner {
	timeout := cfg.Timeout
	if timeout == 0 {
		timeout = 30 * time.Minute
	}
	baseCtx := cfg.BaseCtx
	if baseCtx == nil {
		baseCtx = context.Background()
	}
	return &ExecRunner{
		pythonBin: cfg.PythonBin,
		workerDir: cfg.WorkerDir,
		pool:      cfg.Pool,
		log:       cfg.Log,
		baseCtx:   baseCtx,
		notifier:  cfg.Notifier,
		retention: cfg.Retention,
		notesRoot: cfg.NotesRoot,
		dbSchema:  cfg.DBSchema,
		sem:       make(chan struct{}, 1),
		timeout:   timeout,
		shutdownC: make(chan struct{}),
	}
}

// NewFromEnv는 환경변수에서 설정을 읽어 ExecRunner를 생성한다.
func NewFromEnv(pool JobStatePool, log *logging.Logger) *ExecRunner {
	return NewExecRunner(Config{
		PythonBin: os.Getenv("INGEST_PYTHON"),
		WorkerDir: os.Getenv("INGEST_DIR"),
		Pool:      pool,
		Log:       log,
	})
}

// NewFromEnvCtx는 환경변수 + 서버 수명 컨텍스트로 ExecRunner를 생성한다 (지시 23 A2).
func NewFromEnvCtx(pool JobStatePool, log *logging.Logger, baseCtx context.Context) *ExecRunner {
	return NewExecRunner(Config{
		PythonBin: os.Getenv("INGEST_PYTHON"),
		WorkerDir: os.Getenv("INGEST_DIR"),
		Pool:      pool,
		Log:       log,
		BaseCtx:   baseCtx,
	})
}

// Enabled는 실행기가 활성 상태인지 반환한다.
func (r *ExecRunner) Enabled() bool {
	return r.pythonBin != "" && r.workerDir != ""
}

// Start는 잡을 시작한다. 즉시 반환한다 (지시 23 A1).
// 세마포어 획득은 고루틴 안에서 한다 — 잡이 도는 동안 HTTP 요청이 막히지 않는다.
func (r *ExecRunner) Start(jobID string) {
	// jobID 형식 검사 (인자 주입 방지)
	if !ulidPattern.MatchString(jobID) {
		r.log.Error("잘못된 jobID", fmt.Errorf("형식 불일치"))
		return
	}

	// 비활성 상태면 failed
	if !r.Enabled() {
		ctx := context.Background()
		if err := r.pool.MarkFailed(ctx, jobID, "인제스트 워커 미설정"); err != nil {
			r.log.Error("잡 실패 표시 실패", err)
		}
		return
	}

	// 지시 23 A1: 세마포어 획득을 고루틴 안으로 — Start는 블로킹하지 않음
	r.wg.Add(1)
	go func() {
		defer r.wg.Done()
		select {
		case r.sem <- struct{}{}:
			defer func() { <-r.sem }()
		case <-r.baseCtx.Done():
			// 서버 종료 — 대기 중이던 잡도 포기
			return
		case <-r.shutdownC:
			return
		}
		r.runJob(jobID)
	}()
}

// runJob은 워커 프로세스를 실행한다.
// 지시 23 A2: 서버 수명 컨텍스트(baseCtx)에서 파생 — 서버 종료 시 자식 프로세스도 끝난다.
func (r *ExecRunner) runJob(jobID string) {
	ctx, cancel := context.WithTimeout(r.baseCtx, r.timeout)
	defer cancel()

	// 워커 실행: python -m studio_ingest run <jobID>
	cmd := exec.CommandContext(ctx, r.pythonBin, "-m", "studio_ingest", "run", jobID)
	cmd.Dir = r.workerDir
	cmd.Env = r.buildEnv()

	// 종료 시 정리 — shutdownC 감지
	doneC := make(chan error, 1)
	go func() {
		doneC <- cmd.Run()
	}()

	select {
	case err := <-doneC:
		r.handleExit(jobID, err)
	case <-r.shutdownC:
		_ = cmd.Process.Kill()
		<-doneC
	case <-ctx.Done():
		_ = cmd.Process.Kill()
		<-doneC
		if ctx.Err() == context.DeadlineExceeded {
			r.handleTimeout(jobID)
		}
		// baseCtx 취소(서버 종료)면 상태 변경 없이 종료
	}
}

// handleExit는 프로세스 종료 후 처리한다.
func (r *ExecRunner) handleExit(jobID string, err error) {
	ctx := context.Background()

	// 종료 코드가 0이 아니면 failed
	if err != nil {
		if exitErr, ok := err.(*exec.ExitError); ok {
			// 워커가 스스로 상태를 바꿨을 수 있으므로 확인
			state, stateErr := r.pool.GetState(ctx, jobID)
			if stateErr != nil {
				r.log.Error("잡 상태 조회 실패", stateErr)
				return
			}
			// 아직 running/queued일 때만 failed로
			if state == "running" || state == "queued" {
				detail := fmt.Sprintf("워커 종료 코드 %d", exitErr.ExitCode())
				_ = r.pool.MarkFailed(ctx, jobID, detail)
				// 지시 26 D-7 N2: 인제스트 실패 알림 — 실행기가 종료 뒤 잡 상태를 확인하는 지점 한 곳에서 발행
				r.publishFailedNotification(ctx, jobID, detail)
			}
			return
		}
		// 기타 오류
		state, stateErr := r.pool.GetState(ctx, jobID)
		if stateErr != nil {
			return
		}
		if state == "running" || state == "queued" {
			detail := "워커 실행 오류"
			_ = r.pool.MarkFailed(ctx, jobID, detail)
			// 지시 26 D-7 N2: 인제스트 실패 알림
			r.publishFailedNotification(ctx, jobID, detail)
		}
		return
	}

	// 종료 코드 0 — 워커가 상태를 변경했을 것이므로 아무것도 하지 않음
}

// handleTimeout은 제한 시간 초과 처리한다.
func (r *ExecRunner) handleTimeout(jobID string) {
	ctx := context.Background()
	state, err := r.pool.GetState(ctx, jobID)
	if err != nil {
		return
	}
	if state == "running" || state == "queued" {
		_ = r.pool.MarkFailed(ctx, jobID, "워커 실행 시간 초과 (30분)")
	}
}

// workerEnvAllowlist 는 워커 프로세스에 통과시키는 환경변수 이름 목록이다.
//
// 지시 124 D-110: 여기에 없는 이름은 워커로 지나가지 않는다 — 조용히 버려진다.
// 워커가 새 환경변수를 읽기 시작했는데 이 목록에 넣는 것을 잊으면 워커는 값을
// 받지 못하고 기본값으로 조용히 돈다(지시 99 에서 PGOPTIONS 가 그렇게 사라져
// 한 번 헤맸다). 그래서 워커 소스를 읽는 검사가 이 목록과 대조한다
// (env_guard_test.go). 목록을 꺼내 둔 것은 동작을 바꾸지 않기 위해서다 —
// 같은 자료를 시험이 따로 베껴 쓰지 않게 한다.
//
// 반대 방향(목록에 있는데 워커가 안 읽는 것)은 결함이 아니다 — PATH·HOME 은
// 파이썬과 하위 도구가 쓴다.
var workerEnvAllowlist = map[string]bool{
	"DATABASE_URL": true,
	"UPLOAD_ROOT":  true,
	"REPO_ROOT":    true,
	"PATH":         true,
	"HOME":         true,
	// NOTES_ROOT는 아래에서 주입값으로 덮어쓰거나 없으면 통과시킨다.
	"NOTES_ROOT": true,
	// STUDIO_DB_SCHEMA는 아래에서 주입값으로 덮어쓰거나 없으면 통과시킨다 (지시 99 D-85).
	"STUDIO_DB_SCHEMA": true,
}

// buildEnv는 자식 프로세스에 넘길 환경변수를 구성한다.
// 지시 53 결함 수정: REPO_ROOT를 통과시켰어야 한다.
// 예전 목록에는 DATABASE_URL·UPLOAD_ROOT·PATH·HOME만 있어서 저장소 잡이
// 워커에서 '저장소 루트 미설정'으로 실패했다 — 워커(studio_ingest/worker.py)는
// 이 값으로 저장소 경로를 검증한다(명세 §4.5: 로컬 경로는 REPO_ROOT 아래만 허용).
//
// 지시 58 D-44: 노트 루트도 넘긴다. 서버 기본 노트 루트는 실행 폴더 기준이라
// 워커 기본값(저장소 루트 기준)과 다른 폴더를 볼 수 있었다 — 서버가 실제로 쓰는
// 폴더를 주입값으로 덮어쓴다. 서버 환경변수 NOTES_ROOT가 있어도 주입값이 이긴다.
func (r *ExecRunner) buildEnv() []string {
	env := os.Environ()
	var filtered []string
	// 필요한 환경변수만 통과 (목록은 위 workerEnvAllowlist — 지시 124).
	allowed := workerEnvAllowlist
	for _, e := range env {
		for k := range allowed {
			if len(e) > len(k) && e[:len(k)+1] == k+"=" {
				if k == "NOTES_ROOT" && r.notesRoot != "" {
					// 주입값이 있으면 서버 환경변수 값은 버린다 (한 번만 넘어가게).
					continue
				}
				if k == "STUDIO_DB_SCHEMA" && r.dbSchema != "" {
					// 주입값이 있으면 서버 환경변수 값은 버린다 (지시 99 D-85).
					continue
				}
				filtered = append(filtered, e)
				break
			}
		}
	}

	// 지시 58 D-44: 주입된 노트 루트를 항상 넘긴다 (값은 로그에 싣지 않는다).
	if r.notesRoot != "" {
		filtered = append(filtered, "NOTES_ROOT="+r.notesRoot)
	}
	// 지시 99 D-85: 주입된 스키마 이름을 항상 넘긴다. 스키마 이름은 비밀이 아니다.
	if r.dbSchema != "" {
		filtered = append(filtered, "STUDIO_DB_SCHEMA="+r.dbSchema)
	}
	return filtered
}

// Shutdown은 실행 중인 워커를 정리한다.
func (r *ExecRunner) Shutdown() {
	r.once.Do(func() {
		close(r.shutdownC)
		r.wg.Wait()
	})
}

// publishFailedNotification은 인제스트 실패 알림을 발행한다 (지시 26 D-7 N2).
// 페이로드 생성은 ntfevent가 담당한다 (지시 31 D-20 — 재구축과 한 곳 공유).
// 발행 실패는 로그만 남기고 계속한다 (D-8 — 알림은 파생물).
func (r *ExecRunner) publishFailedNotification(ctx context.Context, jobID, errorDetail string) {
	if r.notifier == nil {
		return
	}

	// 본문에 접속 문자열·경로를 싣지 않는다 — error_detail의 짧은 사유만.
	p := ntfevent.IngestFailed(jobID, errorDetail)
	targetScreen := &p.TargetScreen
	if err := r.notifier.Publish(ctx, p.EventKey, p.Level, p.Title, p.Body, targetScreen, p.TargetParams, r.retention); err != nil {
		r.log.Error("알림 발행 실패 (인제스트 실패)", err)
	}
}

// ValidateJobID는 jobID가 ULID 형식인지 확인한다.
func ValidateJobID(jobID string) bool {
	return ulidPattern.MatchString(jobID)
}

// 워커 폴더 확인 헬퍼.
func WorkerDirExists(dir string) bool {
	info, err := os.Stat(filepath.Join(dir, "studio_ingest"))
	return err == nil && info.IsDir()
}
