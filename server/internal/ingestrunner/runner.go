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

// Config는 ExecRunner 설정이다.
type Config struct {
	PythonBin string
	WorkerDir string
	Pool      JobStatePool
	Log       *logging.Logger
	Timeout   time.Duration   // 기본 30분
	BaseCtx   context.Context // 서버 수명 컨텍스트 (지시 23 A2) — nil이면 Background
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
				_ = r.pool.MarkFailed(ctx, jobID, fmt.Sprintf("워커 종료 코드 %d", exitErr.ExitCode()))
			}
			return
		}
		// 기타 오류
		state, stateErr := r.pool.GetState(ctx, jobID)
		if stateErr != nil {
			return
		}
		if state == "running" || state == "queued" {
			_ = r.pool.MarkFailed(ctx, jobID, "워커 실행 오류")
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

// buildEnv는 자식 프로세스에 넘길 환경변수를 구성한다.
// DATABASE_URL과 UPLOAD_ROOT만 넘긴다 (지시 22).
func (r *ExecRunner) buildEnv() []string {
	env := os.Environ()
	var filtered []string
	// 필요한 환경변수만 통과
	allowed := map[string]bool{
		"DATABASE_URL": true,
		"UPLOAD_ROOT":  true,
		"PATH":         true,
		"HOME":         true,
	}
	for _, e := range env {
		for k := range allowed {
			if len(e) > len(k) && e[:len(k)+1] == k+"=" {
				filtered = append(filtered, e)
				break
			}
		}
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

// ValidateJobID는 jobID가 ULID 형식인지 확인한다.
func ValidateJobID(jobID string) bool {
	return ulidPattern.MatchString(jobID)
}

// 워커 폴더 확인 헬퍼.
func WorkerDirExists(dir string) bool {
	info, err := os.Stat(filepath.Join(dir, "studio_ingest"))
	return err == nil && info.IsDir()
}
