// Package ntfevent는 알림 이벤트의 페이로드 생성을 모은다.
// 지시 26 D-7의 발행 코드와 지시 31 D-20의 재구축 코드가 한 곳을 공유한다 —
// 제목·본문·등급·targetScreen을 만드는 로직은 이 패키지에만 있고,
// 발행처(인제스트 커밋·인제스트 실패·백업 성공/실패)와 재구축 모두 같은 함수를 쓴다.
// 재발행은 ntfstore.Publish의 event_key 중복 무시(ON CONFLICT DO NOTHING)로 멱등하다.
package ntfevent

import "strconv"

// Payload는 알림 1건의 발행 정보다.
// Level은 API 표기("info" | "action-required")이고 DB 표기로의 매핑은 ntfstore가 한다.
type Payload struct {
	EventKey     string
	Level        string
	Title        string
	Body         *string
	TargetScreen string
	TargetParams []byte
}

// IngestCommitted는 인제스트 커밋 성공 알림 페이로드를 만든다 (지시 26 D-7 N1).
// 검수 대기가 1건 이상이면 검수 큐 화면, 아니면 인제스트 화면으로 이동시킨다.
func IngestCommitted(jobID string, nodeCount, pendingCount int) Payload {
	body := formatBody(nodeCount, pendingCount)
	targetScreen := "/ingest"
	if pendingCount > 0 {
		targetScreen = "/review"
	}
	return Payload{
		EventKey:     "ingest.committed:" + jobID,
		Level:        "info",
		Title:        "인제스트 완료",
		Body:         &body,
		TargetScreen: targetScreen,
	}
}

// IngestFailed는 인제스트 실패 알림 페이로드를 만든다 (지시 26 D-7 N2).
// 본문에 접속 문자열·경로를 싣지 않는다 — error_detail의 짧은 사유만.
func IngestFailed(jobID, errorDetail string) Payload {
	return Payload{
		EventKey:     "ingest.failed:" + jobID,
		Level:        "action-required",
		Title:        "인제스트 실패",
		Body:         &errorDetail,
		TargetScreen: "/ingest",
	}
}

// BackupSucceeded는 백업 성공 알림 페이로드를 만든다 (지시 26 D-7 N3).
func BackupSucceeded(backupID string) Payload {
	return Payload{
		EventKey:     "backup.succeeded:" + backupID,
		Level:        "info",
		Title:        "백업 완료",
		TargetScreen: "/backups",
	}
}

// BackupFailed는 백업 실패 알림 페이로드를 만든다 (지시 26 D-7 N3).
func BackupFailed(backupID string) Payload {
	return Payload{
		EventKey:     "backup.failed:" + backupID,
		Level:        "action-required",
		Title:        "백업 실패",
		TargetScreen: "/backups",
	}
}

// MigrationSucceeded는 물리적 통합 완료 알림 페이로드를 만든다 (지시 32 D-23 ⑥).
func MigrationSucceeded(migrationID string) Payload {
	body := "버킷 병합이 완료되었습니다. 원본 스토어는 아카이브로 보존되어 있습니다."
	return Payload{
		EventKey:     "migration.succeeded:" + migrationID,
		Level:        "info",
		Title:        "물리적 통합 완료",
		Body:         &body,
		TargetScreen: "/settings",
	}
}

// MigrationFailed는 마이그레이션 실패 알림 페이로드를 만든다 (지시 32 D-23 ⑥).
// 본문에 접속 문자열·경로를 싣지 않는다 — 실패 사유의 짧은 요약만.
func MigrationFailed(migrationID, errorDetail string) Payload {
	body := errorDetail
	return Payload{
		EventKey:     "migration.failed:" + migrationID,
		Level:        "action-required",
		Title:        "통합 모드 전환 실패",
		Body:         &body,
		TargetScreen: "/settings",
	}
}

// RestoreCompleted는 논리 복원 완료 알림 페이로드를 만든다 (지시 32 D-24).
func RestoreCompleted(migrationID string) Payload {
	body := "스냅샷 복원이 완료되어 논리 통합 모드로 되돌렸습니다."
	return Payload{
		EventKey:     "migration.restored:" + migrationID,
		Level:        "info",
		Title:        "논리 통합 복원 완료",
		Body:         &body,
		TargetScreen: "/settings",
	}
}

// BucketPurged는 버킷 완전 삭제 알림 페이로드를 만든다 (지시 51 D-40 — 한계 L8 해소).
// 본문에 경로나 접속 문자열을 싣지 않는다 — 보관 폴더 비우기는 사용자가 직접한다.
func BucketPurged(bucketID string) Payload {
	body := "버킷을 완전히 삭제했습니다. 마크다운 원본은 보존됩니다."
	return Payload{
		EventKey:     "bucket.purged:" + bucketID,
		Level:        "info",
		Title:        "버킷 완전 삭제",
		Body:         &body,
		TargetScreen: "/buckets",
	}
}

// formatBody는 인제스트 커밋 알림 본문을 만든다 (지시 26 — 기존 포맷 유지).
func formatBody(nodeCount, pendingCount int) string {
	if pendingCount > 0 {
		return "노드 " + strconv.Itoa(nodeCount) + "개, 검수 대기 " + strconv.Itoa(pendingCount) + "건"
	}
	return "노드 " + strconv.Itoa(nodeCount) + "개"
}
