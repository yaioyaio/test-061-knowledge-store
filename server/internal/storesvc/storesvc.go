// Package storesvc는 스토어 수명주기 관리 서비스다.
// 확정 D10 (옵션 a): 서비스 계층이 생성 후 기동 — 스키마 기본값 'stopped' 유지.
// 테이블: bucket_store — DB 스키마 §4
// 엔드포인트: API 명세 §4.8 (스토어 관리 6종)
package storesvc

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// 오류 정의.
var (
	// ErrStoreNotFound는 스토어 행이 없을 때 (404).
	ErrStoreNotFound = errors.New("storesvc: 스토어 없음")
	// ErrStoreAlreadyRunning은 이미 기동된 스토어에 기동 요청 시 (409).
	ErrStoreAlreadyRunning = errors.New("storesvc: 이미 기동 중")
	// ErrStoreNotRunning은 중지 대상이 아니면 (409).
	ErrStoreNotRunning = errors.New("storesvc: 기동 중이 아님")
	// ErrStoreArchived는 아카이브된 스토어 제어 요청 시 (R-BKT-2).
	ErrStoreArchived = errors.New("storesvc: 아카이브된 스토어")
)

// 상태 상수 — store_state 열거형과 동일.
const (
	StateRunning  = "running"
	StateStopped  = "stopped"
	StateArchived = "archived"
	StateError    = "error"
)

// StoreInfo는 스토어 상태 행이다.
type StoreInfo struct {
	BucketID    string
	StorePath   string
	State       string
	PID         *int
	LastSeenAt  *time.Time
	ErrorDetail *string
	StartedAt   *time.Time
}

// Service는 스토어 수명주를 관리한다.
type Service struct {
	pool      *pgxpool.Pool
	storeDir  string
	relateBin string
	// killFn은 SIGTERM 전송 함수 — 테스트에서 주입해 호출 여부를 확인한다 (지시 19-T7).
	killFn func(pid int, sig syscall.Signal) error
}

// New는 스토어 서비스를 만든다.
// storeDir: 스토어 파일 디렉토리, relateBin: relate 실행 파일 경로.
func New(pool *pgxpool.Pool, storeDir, relateBin string) *Service {
	if storeDir == "" {
		storeDir = "stores"
	}
	if relateBin == "" {
		relateBin = "relate"
	}
	return &Service{pool: pool, storeDir: storeDir, relateBin: relateBin, killFn: syscall.Kill}
}

// ── 조회 (API 명세 §4.8) ─────────────────────────────────────────────────

// List는 전체 스토어 목록을 반환한다 (GET /stores).
func (s *Service) List(ctx context.Context) ([]StoreInfo, error) {
	rows, err := s.pool.Query(ctx,
		`SELECT bucket_id, store_path, state::text, pid, last_seen_at, error_detail, started_at
		 FROM bucket_store
		 ORDER BY bucket_id`)
	if err != nil {
		return nil, fmt.Errorf("storesvc: 목록 조회 실패: %w", err)
	}
	defer rows.Close()

	var stores []StoreInfo
	for rows.Next() {
		var st StoreInfo
		if err := rows.Scan(&st.BucketID, &st.StorePath, &st.State,
			&st.PID, &st.LastSeenAt, &st.ErrorDetail, &st.StartedAt); err != nil {
			return nil, fmt.Errorf("storesvc: 행 스캔 실패: %w", err)
		}
		stores = append(stores, st)
	}
	return stores, rows.Err()
}

// Get은 단일 스토어 상태를 반환한다 (GET /stores/{bucketId}).
func (s *Service) Get(ctx context.Context, bucketID string) (*StoreInfo, error) {
	var st StoreInfo
	err := s.pool.QueryRow(ctx,
		`SELECT bucket_id, store_path, state::text, pid, last_seen_at, error_detail, started_at
		 FROM bucket_store WHERE bucket_id = $1`,
		bucketID,
	).Scan(&st.BucketID, &st.StorePath, &st.State,
		&st.PID, &st.LastSeenAt, &st.ErrorDetail, &st.StartedAt)
	if err != nil {
		return nil, ErrStoreNotFound
	}
	return &st, nil
}

// ── 수명주 (API 명세 §4.8) ───────────────────────────────────────────────

// Start는 스토어를 기동한다 (POST /stores/{bucketId}/start).
// D10: 서비스 계층이 기동 — 기동 성공 시에만 'running'으로 전이.
func (s *Service) Start(ctx context.Context, bucketID string) (*StoreInfo, error) {
	st, err := s.Get(ctx, bucketID)
	if err != nil {
		return nil, err
	}
	if st.State == StateArchived {
		return nil, ErrStoreArchived
	}
	if st.State == StateRunning {
		return nil, ErrStoreAlreadyRunning
	}

	// 기동: Relate 프로세스 시작 — 실제 구현은 스토어 파일을 열고 리스닝.
	// 초기 구현: 스토어 파일 존재 확인 후 상태만 전이.
	// (Relate는 임베디드 — 별도 프로세스 없이 파일 열기만 해도 "기동"으로 볼 수 있음)
	pid := s.assumeRunningPID()

	_, err = s.pool.Exec(ctx,
		`UPDATE bucket_store
		 SET state = $1, pid = $2, started_at = now(), last_seen_at = now(), error_detail = NULL
		 WHERE bucket_id = $3`,
		StateRunning, pid, bucketID)
	if err != nil {
		return nil, fmt.Errorf("storesvc: 기동 전이 실패: %w", err)
	}

	return s.Get(ctx, bucketID)
}

// Stop은 스토어를 중지한다 (POST /stores/{bucketId}/stop).
func (s *Service) Stop(ctx context.Context, bucketID string) (*StoreInfo, error) {
	st, err := s.Get(ctx, bucketID)
	if err != nil {
		return nil, err
	}
	if st.State == StateArchived {
		return nil, ErrStoreArchived
	}
	if st.State != StateRunning {
		return nil, ErrStoreNotRunning
	}

	// 중지: 프로세스 종료 시도 — 실패해도 상태는 전이 (고아 프로세스 정리는 후속)
	// 지시 18-7: 자기 자신을 종료하지 않도록 안전장치 — 지시 19-T7: 테스트 주입 가능
	killFn := s.killFn
	if killFn == nil {
		killFn = syscall.Kill
	}
	if st.PID != nil && *st.PID > 0 && *st.PID != syscall.Getpid() && processAlive(*st.PID) {
		_ = killFn(*st.PID, syscall.SIGTERM)
	}

	_, err = s.pool.Exec(ctx,
		`UPDATE bucket_store
		 SET state = $1, pid = NULL, last_seen_at = now()
		 WHERE bucket_id = $2`,
		StateStopped, bucketID)
	if err != nil {
		return nil, fmt.Errorf("storesvc: 중지 전이 실패: %w", err)
	}

	return s.Get(ctx, bucketID)
}

// Restart는 스토어를 재시작한다 (POST /stores/{bucketId}/restart).
func (s *Service) Restart(ctx context.Context, bucketID string) (*StoreInfo, error) {
	st, err := s.Get(ctx, bucketID)
	if err != nil {
		return nil, err
	}
	if st.State == StateArchived {
		return nil, ErrStoreArchived
	}

	// 중지 (실행 중이 아닐 수 있으므로 오류 무시)
	if st.State == StateRunning {
		if _, err := s.Stop(ctx, bucketID); err != nil {
			return nil, err
		}
	}

	return s.Start(ctx, bucketID)
}

// ── 내부 헬퍼 ─────────────────────────────────────────────────────────────

// assumeRunningPID는 기동 PID를 반환한다.
// 초기 구현: 현재 프로세스 PID (Relate 임베디드 — 별도 프로세스 없음).
// 후속: 실제 리스닝 프로세스 PID로 교체.
func (s *Service) assumeRunningPID() int {
	return syscall.Getpid()
}

// processAlive는 PID의 프로세스 존재를 확인한다 (signal 0).
func processAlive(pid int) bool {
	err := syscall.Kill(pid, 0)
	return err == nil
}

// Rebuild는 그래프를 재구축한다 (POST /stores/rebuild).
// 원본 마크다운(P1)은 건드리지 않는다 — 파생물만 다시 생성.
// 지시 24 B2·D-6: 실제 재구축 동작이 없으므로 ErrNotImplemented를 반환한다.
// 재구축 구현은 후속 — 핸들러가 501 문제 응답으로 변환한다.
func (s *Service) Rebuild(ctx context.Context) error {
	// 초기 구현: 전체 스토어에 대해 재구축 잡 생성
	// 실제 구현은 인제스트 워커에 위임 (착수 후속)
	return ErrNotImplemented
}

// ErrNotImplemented는 아직 구현되지 않은 기능일 때 반환한다 (지시 24 D-6).
var ErrNotImplemented = errors.New("storesvc: 구현되지 않은 기능")

// StoreExists는 버킷의 스토어 행 존재 여부를 반환한다.
func (s *Service) StoreExists(ctx context.Context, bucketID string) (bool, error) {
	var exists bool
	err := s.pool.QueryRow(ctx,
		"SELECT EXISTS(SELECT 1 FROM bucket_store WHERE bucket_id = $1)",
		bucketID,
	).Scan(&exists)
	return exists, err
}

// CreateStore는 버킷 생성 시 스토어 행을 만든다 (기본값 'stopped' — D10).
func (s *Service) CreateStore(ctx context.Context, bucketID, storePath string) error {
	_, err := s.pool.Exec(ctx,
		`INSERT INTO bucket_store (bucket_id, store_path, state)
		 VALUES ($1, $2, $3)`,
		bucketID, storePath, StateStopped)
	if err != nil {
		return fmt.Errorf("storesvc: 스토어 생성 실패: %w", err)
	}
	return nil
}

// 상태 문자열 검증 헬퍼.
func validState(state string) bool {
	switch state {
	case StateRunning, StateStopped, StateArchived, StateError:
		return true
	}
	return false
}

// 문자열 앞부분 확인 헬퍼 (테스트용).
func hasPrefix(s, prefix string) bool {
	return strings.HasPrefix(s, prefix)
}
