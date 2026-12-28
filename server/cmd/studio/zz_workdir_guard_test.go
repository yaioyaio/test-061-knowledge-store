// 이 패키지의 테스트가 서버 패키지 폴더에 파일·폴더를 남기지 않는지 검사한다 (지시 78 D-64).
//
// go test는 각 패키지의 소스 폴더에서 실행되므로 테스트가 상대 경로나 기본 경로를
// 그대로 넘기면 이 폴더에 항목이 생긴다. 실제로 이 패키지가 조립에 폴더 경로를 비워
// 넘겨 ws-local/notes 를 만들었고, 그 잔여물이 다른 실행의 상태까지 바꾼다
// (지시 77에서 본 중복 링크 409가 그런 종류다). 코딩 규칙이 '임시 폴더만 쓴다'고
// 정해도 지키지 않으면 아무도 모른다 — 그래서 남기면 실패한다.
//
// 가드는 남긴 항목을 지우지 않는다. 원인 테스트가 임시 폴더를 쓰도록 고치는 것이 답이고,
// 지우면 원인이 숨겨진다. 예외 목록도 두지 않는다.
//
// 이 실행이 만든 격리 스키마(e2e_iso_ 접두사)가 남지 않았는지도 m.Run() 뒤에 확인한다
// (지시 87 관문, 지시 88 (마) ①). 격리 풀이 아닌 연결(기준 풀)로 센다 — 다른 실행이
// 만든 것은 건드리지 않는다. 만든 것이 0개면 그냥 통과한다 (지시 88 (마) ①).
package main

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/yaioyaio/knowledge-studio/server/internal/testguard"
)

func TestMain(m *testing.M) {
	code := testguard.Run(m.Run)
	if code != 0 {
		// 테스트 실패나 폴더 잔여물이 있으면 격리 잔여 확인은 건너뛴다.
		os.Exit(code)
	}

	// 모든 테스트가 끝난 뒤 — 이 실행이 만든 격리 스키마가 남지 않았는지 확인한다.
	// 만든 것이 0개면 그냥 통과한다 (지시 88 (마) ① — 건너뛰지 않는다).
	e2eIsoCreated.mu.Lock()
	created := append([]string(nil), e2eIsoCreated.names...)
	e2eIsoCreated.mu.Unlock()
	if len(created) > 0 {
		base, err := e2ePoolForTestMain()
		if err != nil {
			fmt.Fprintf(os.Stderr, "기준 풀 생성 실패: %v\n", err)
			os.Exit(1)
		}
		defer base.Close()
		for _, name := range created {
			var exists bool
			err := base.QueryRow(context.Background(),
				`SELECT EXISTS(SELECT 1 FROM information_schema.schemata WHERE schema_name = $1)`,
				name).Scan(&exists)
			if err != nil {
				fmt.Fprintf(os.Stderr, "스키마 잔여 확인 실패: %v\n", err)
				os.Exit(1)
			}
			if exists {
				fmt.Fprintf(os.Stderr, "이 실행이 만든 격리 스키마가 남아 있음: %s\n", name)
				os.Exit(1)
			}
		}
	}
	os.Exit(code)
}

// e2ePoolForTestMain은 TestMain용 기준 풀을 만든다 (테스트 컨텍스트가 없으므로 직접).
func e2ePoolForTestMain() (*pgxpool.Pool, error) {
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = testDatabaseURL
	}
	pool, err := pgxpool.New(context.Background(), dbURL)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	return pool, nil
}
