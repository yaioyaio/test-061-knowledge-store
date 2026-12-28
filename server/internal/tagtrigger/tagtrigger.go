// tagtrigger는 태그 자동 재계산 요청을 관리한다 (지시 28 D-15).
// wikitrigger와 같은 방식: 비동기, 중복 합치기(전역 1건), 실패는 로그만, 서버 종료 시 대기.
// 태그는 파생물이라 재계산 실패가 원 요청(커밋·검수 판정)을 실패시키지 않는다.
package tagtrigger

import (
	"context"
	"sync"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// Recalculator는 태그 재계산 함수의 시그니처다.
// 조립 시 taghandler.RecalculateAll을 래핑해 넘긴다 (반환 값은 트리거에서 무시).
type Recalculator func(ctx context.Context) error

// Trigger는 태그 재계산 요청을 관리한다.
type Trigger struct {
	recalc  Recalculator
	log     *logging.Logger
	wg      sync.WaitGroup
	mu      sync.Mutex
	running bool // 실행 중 플래그 (전역 1건)
	pending bool // 대기 1건 플래그
	ctx     context.Context
	cancel  context.CancelFunc
}

// New는 트리거를 생성한다.
// ctx는 서버 수명 컨텍스트다 — 요청 컨텍스트를 쓰지 않는다.
func New(recalc Recalculator, log *logging.Logger, ctx context.Context) *Trigger {
	ctx, cancel := context.WithCancel(ctx)
	return &Trigger{
		recalc: recalc,
		log:    log,
		ctx:    ctx,
		cancel: cancel,
	}
}

// Request는 태그 재계산을 요청한다.
// 이미 실행 중이면 대기 1건으로 표시하고 즉시 반환한다.
// 대기가 이미 있으면 무시한다 (합치기).
func (t *Trigger) Request() {
	t.mu.Lock()
	defer t.mu.Unlock()

	if t.running {
		t.pending = true
		t.log.Info("태그 재계산 요청 — 실행 중, 대기로 표시")
		return
	}

	t.running = true
	t.wg.Add(1)

	go func() {
		defer t.wg.Done()
		defer func() {
			t.mu.Lock()
			t.running = false
			if t.pending {
				t.pending = false
				t.mu.Unlock()
				t.Request() // 재귀 — 한 번만 더
				return
			}
			t.mu.Unlock()
		}()

		if err := t.recalc(t.ctx); err != nil {
			// 실패가 원 요청을 실패시키지 않음, 로그만
			t.log.Error("태그 자동 재계산 실패", err)
			return
		}
		t.log.Info("태그 자동 재계산 완료")
	}()
}

// Wait은 서버 종료 시 진행 중 작업을 기다린다.
func (t *Trigger) Wait() {
	t.wg.Wait()
}

// Shutdown은 진행 중 작업을 취소하고 대기한다.
func (t *Trigger) Shutdown() {
	t.cancel()
	t.wg.Wait()
}
