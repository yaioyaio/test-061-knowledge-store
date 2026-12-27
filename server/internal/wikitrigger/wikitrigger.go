// wikitrigger는 그래프 변경 시 위키 자동 재생성을 관리한다 (지시 12-B).
// 조건:
// (a) 원래 요청을 지연시키지 않음 — 비동기
// (b) 재생성 실패가 원 요청을 실패시키지 않음 — 로그만
// (c) 같은 버킷에 대한 연이은 요청은 한 번으로 합침 — 버킷별 플래그 + 대기 1건
// (d) 서버 종료 시 대기 — WaitGroup
// (e) 요청 컨텍스트가 아닌 서버 수명 컨텍스트 사용
package wikitrigger

import (
	"context"
	"sync"

	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

// Regenerator는 위키 재생성 함수의 시그니처다.
// wikihandler.GenerateForBucket이 이 인터페이스를 구현한다.
type Regenerator interface {
	GenerateForBucket(ctx context.Context, bucketID string) (int, []string, error)
}

// Trigger는 위키 자동 재생성 요청을 관리한다.
type Trigger struct {
	regen   Regenerator
	log     *logging.Logger
	wg      sync.WaitGroup // 서버 종료 시 대기용
	mu      sync.Mutex
	running map[string]bool    // 버킷별 실행 중 플래그
	pending map[string]bool    // 버킷별 대기 1건 플래그
	ctx     context.Context    // 서버 수명 컨텍스트
	cancel  context.CancelFunc // 종료 시 컨텍스트 취소
}

// New는 트리거를 생성한다.
// ctx는 서버 수명 컨텍스트다 — 요청 컨텍스트를 쓰지 않는다 (조건 e).
func New(regen Regenerator, log *logging.Logger, ctx context.Context) *Trigger {
	ctx, cancel := context.WithCancel(ctx)
	return &Trigger{
		regen:   regen,
		log:     log,
		running: make(map[string]bool),
		pending: make(map[string]bool),
		ctx:     ctx,
		cancel:  cancel,
	}
}

// Request는 버킷의 위키 재생성을 요청한다 (조건 a·c).
// 이미 실행 중이면 대기 1건으로 표시하고 즉시 반환한다.
// 대기가 이미 있으면 무시한다 (합치기).
func (t *Trigger) Request(bucketID string) {
	t.mu.Lock()
	defer t.mu.Unlock()

	// 이미 실행 중 — 대기 1건만 표시
	if t.running[bucketID] {
		t.pending[bucketID] = true
		t.log.WithJob("", bucketID).Info("위키 재생성 요청 — 실행 중, 대기로 표시")
		return
	}

	// 실행 시작
	t.running[bucketID] = true
	t.wg.Add(1)

	go func() {
		defer t.wg.Done()
		defer func() {
			t.mu.Lock()
			delete(t.running, bucketID)
			// 대기 중이었다면 다시 실행
			if t.pending[bucketID] {
				delete(t.pending, bucketID)
				t.mu.Unlock()
				t.Request(bucketID) // 재귀 — 한 번만 더
				return
			}
			t.mu.Unlock()
		}()

		_, _, err := t.regen.GenerateForBucket(t.ctx, bucketID)
		if err != nil {
			// 조건 b — 실패가 원 요청을 실패시키지 않음, 로그만
			t.log.WithJob("", bucketID).Error("위키 자동 재생성 실패", err)
			return
		}
		t.log.WithJob("", bucketID).Info("위키 자동 재생성 완료")
	}()
}

// Wait은 서버 종료 시 진행 중 작업을 기다린다 (조건 d).
// 고루틴 누수를 막는다.
func (t *Trigger) Wait() {
	t.wg.Wait()
}

// Shutdown은 진행 중 작업을 취소하고 대기한다.
// 서버 종료 시 호출한다.
func (t *Trigger) Shutdown() {
	t.cancel()
	t.wg.Wait()
}
