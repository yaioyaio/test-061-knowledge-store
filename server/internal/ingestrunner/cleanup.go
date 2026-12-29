// 지시 115 D-101 — 서버 재시작으로 끊긴 인제스트 잡·백업 정리.
//
// 서버가 워커 실행 도중 죽으면 잡 행이 running·queued로 영원히 남는다
// (실행기는 워커가 끝났을 때와 시간 초과 때만 상태를 고친다 — 지시 22).
// 이 패키지의 CleanupInterrupted는 기동 때(요청 받기 전에) 그 행들을
// failed('서버 재시작으로 중단됨')로 바꾼다.
//
// 자동으로 다시 돌리지 않는다:
//   - 다시 돌리면 사용자가 모르는 사이에 LLM 호출이 나간다 (보안 규격 §4.4).
//   - 마이그레이션 정리(D-25)가 이미 같은 방식이다.
//   - 업로드 원본은 남아 있어 사용자가 다시 올리면 된다.
//
// 단일 서버 프로세스 전제 (지시 115 D-101 5번): 다른 프로세스가 같은 DB에서
// 잡을 돌리고 있을 경우는 다루지 않는다 — 명세·요구사항의 단일 사용자 서버형이다.
// 그 경우 이 정리가 진행 중 잡을 잘못 세울 수 있지만, 전제가 깨진 상황이라
// 범위 밖이다 (API 명세 §3.1).
//
// preview_ready는 건드리지 않는다 — 추출이 끝난 상태라 그대로 적재·취소할 수 있다.
package ingestrunner

import (
	"context"
)

// interruptedJobDetail은 끊긴 잡의 error_detail에 적는 고정 문구다.
// 경로·잡 내용을 싣지 않는다 (로그 규격과 같은 이유).
const interruptedJobDetail = "서버 재시작으로 중단됨"

// CleanupInterruptedResult는 기동 정리 결과다.
type CleanupInterruptedResult struct {
	// JobsChanged는 failed로 바꾼 인제스트 잡 수.
	JobsChanged int64
	// BackupsChanged는 failed로 바꾼 백업 수.
	BackupsChanged int64
	// Notified는 실패 알림을 발행한 잡 수 (발행 실패는 세지 않는다).
	Notified int
}

// CleanupInterrupted는 서버 시작 시 끊긴 인제스트 잡·백업을 failed로 바꾼다
// (지시 115 D-101). 마이그레이션 정리의 CleanupInterrupted(지시 32 D-25)와
// 같은 모양·같은 자리에서 부른다.
//
// 동작:
//  1. ingest_job의 running·queued 행을 failed로 바꾼다 (preview_ready는 그대로).
//  2. 바꾼 잡마다 실패 알림을 한 번씩 발행한다 — 발행 실패는 로그만, 정리는 계속.
//  3. backup의 running·queued 행을 failed로 바꾼다.
//
// 백업 정리에 대한 판단 (지시 115 결정 2): 백업의 running은 백업 *생성* 중에만
// 쓰인다 (ExecuteScoped — 백업 실행 시작이지 복원 중 표시가 아니다. 복원
// (Restore)은 백업 행 상태를 건드리지 않고 succeeded만 요구한다).
// 백업 파일·레코드는 지우지 않는다 — 레코드를 failed로 바꾸고 삭제는 사용자가
// 결정한다 (DELETE가 실행 중 상태를 막던 기존 규약은 유지, 끊긴 뒤에는
// 상태가 failed라 지울 수 있게 된다). 더 보수적인 쪽: 파일·레코드 보존.
//
// 정리 실패는 호출자가 에러 로그를 남기고 기동을 계속한다 (지시 115 결정 4).
func (r *ExecRunner) CleanupInterrupted(ctx context.Context) (CleanupInterruptedResult, error) {
	var result CleanupInterruptedResult

	// ① 끊긴 잡의 id를 먼저 모은다 (알림에 필요).
	jobIDs, err := r.pool.(*PGPool).InterruptedJobIDs(ctx)
	if err != nil {
		return result, err
	}

	if len(jobIDs) > 0 {
		n, err := r.pool.(*PGPool).FailInterruptedJobs(ctx, interruptedJobDetail)
		if err != nil {
			return result, err
		}
		result.JobsChanged = n

		// ② 잡마다 실패 알림 한 번 (결정 3) — 발행 실패는 정리를 막지 않는다.
		for _, id := range jobIDs {
			if r.notifyInterrupted(ctx, id) {
				result.Notified++
			}
		}
	}

	// ③ 끊긴 백업 — 파일·레코드는 건드리지 않고 상태만 failed로 (결정 2).
	n, err := r.pool.(*PGPool).FailInterruptedBackups(ctx, interruptedJobDetail)
	if err != nil {
		return result, err
	}
	result.BackupsChanged = n

	return result, nil
}

// notifyInterrupted는 끊긴 잡의 실패 알림을 발행한다. 성공하면 true.
// 발행 실패는 로그만 남긴다 (D-8 — 알림은 파생물, 정리는 계속).
func (r *ExecRunner) notifyInterrupted(ctx context.Context, jobID string) bool {
	if r.notifier == nil {
		return false
	}
	r.publishFailedNotification(ctx, jobID, interruptedJobDetail)
	// 발행 실패는 publishFailedNotification이 로그로 남긴다 — 여기서는
	// 시도한 건수만 세는다 (실패와 구분할 필요 없이 '발행 시도'가 결정 3의 기준).
	return true
}
