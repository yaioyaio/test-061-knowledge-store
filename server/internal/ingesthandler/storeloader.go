// storeloader.go는 커밋 전 스토어 초기화 어댑터다 (지시 23 B2).
// storesvc.Service를 감싸 ingesthandler.StoreLoader 인터페이스를 구현한다.
package ingesthandler

import (
	"context"

	"github.com/yaioyaio/knowledge-studio/server/internal/storesvc"
)

// StoreLoaderAdapter는 storesvc.Service를 StoreLoader로 감싼다.
type StoreLoaderAdapter struct {
	svc      *storesvc.Service
	storeDir string
	pathFn   func(bucketID string) string
}

// NewStoreLoaderAdapter는 스토어 로더 어댑터를 생성한다.
// pathFn이 nil이면 "stores/{bucketID}.rl" 경로를 쓴다.
func NewStoreLoaderAdapter(svc *storesvc.Service, storeDir string, pathFn func(bucketID string) string) *StoreLoaderAdapter {
	if storeDir == "" {
		storeDir = "stores"
	}
	if pathFn == nil {
		pathFn = func(bucketID string) string {
			return storeDir + "/" + bucketID + ".rl"
		}
	}
	return &StoreLoaderAdapter{svc: svc, storeDir: storeDir, pathFn: pathFn}
}

// EnsureStore는 버킷의 스토어 행이 없으면 만든다 (지시 23 B2).
// 이미 있으면 아무것도 하지 않는다 (멱등).
func (a *StoreLoaderAdapter) EnsureStore(ctx context.Context, bucketID string) error {
	exists, err := a.svc.StoreExists(ctx, bucketID)
	if err != nil {
		return err
	}
	if exists {
		return nil
	}
	return a.svc.CreateStore(ctx, bucketID, a.pathFn(bucketID))
}
