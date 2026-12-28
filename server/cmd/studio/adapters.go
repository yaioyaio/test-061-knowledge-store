// adapters.go는 조립 시점에 쓰는 어댑터와 미들웨어다 (지시 53 T1 — assembly.go에서 분리).
// 기존 구현은 그대로 옮긴 것이고 동작을 바꾸지 않는다.
package main

import (
	"context"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5/middleware"

	"github.com/yaioyaio/knowledge-studio/server/internal/authstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/bucketstore"
	"github.com/yaioyaio/knowledge-studio/server/internal/graphhandler"
	"github.com/yaioyaio/knowledge-studio/server/internal/logging"
)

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
