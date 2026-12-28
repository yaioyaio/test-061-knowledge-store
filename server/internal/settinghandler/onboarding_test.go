// 지시 50 D-39 테스트 — 온보딩 완료 설정 키 (한계 L9 해소).
// 확인: 기본값 false / true 저장 후 조회 / 불리언 아닌 값 거부 / true→false 되돌림.
// 시드 행이 없는 DB에서도 저장이 유실되지 않는지(UPSERT) 함께 본다.

package settinghandler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// onboardingCompleted는 조회 응답의 온보딩 완료 값이다.
func getCompleted(t *testing.T, h *Handler) bool {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/settings", nil)
	rec := httptest.NewRecorder()
	h.Get(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Onboarding struct {
			Completed bool `json:"completed"`
		} `json:"onboarding"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("본문 파싱 실패: %v (본문: %s)", err, rec.Body.String())
	}
	return resp.Onboarding.Completed
}

// putCompleted는 설정을 PUT하고 상태 코드를 돌려준다.
func putCompleted(t *testing.T, h *Handler, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPut, "/settings", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.Update(rec, req)
	return rec
}

// TestOnboardingCompletedDefaultFalse는 시드 기본값이 false인지 확인한다 (지시 50 D-39).
func TestOnboardingCompletedDefaultFalse(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	// 원래 값을 읽어 두고 되돌린다 — 개발 DB의 설정을 테스트가 바꿔선 안 된다.
	var original []byte
	rowExisted := pool.QueryRow(ctx,
		"SELECT value FROM setting WHERE key = 'onboardingCompleted'").Scan(&original) == nil
	t.Cleanup(func() {
		if rowExisted {
			_, _ = pool.Exec(ctx,
				"UPDATE setting SET value = $1 WHERE key = 'onboardingCompleted'", original)
		} else {
			_, _ = pool.Exec(ctx,
				"DELETE FROM setting WHERE key = 'onboardingCompleted'")
		}
	})

	// 기본값 확인 — 행을 지운 상태에서 조회하면 false (행이 없어도 false).
	_, _ = pool.Exec(ctx, "DELETE FROM setting WHERE key = 'onboardingCompleted'")
	if got := getCompleted(t, h); got {
		t.Errorf("기본 조회 완료 = %v, 기대 false", got)
	}

	// 시드 행을 되돌린 뒤에도 기본값 경로를 확인한다.
	_, _ = pool.Exec(ctx,
		"INSERT INTO setting (key, value) VALUES ('onboardingCompleted', 'false') ON CONFLICT (key) DO UPDATE SET value = 'false'")
	if got := getCompleted(t, h); got {
		t.Errorf("시드 행 조회 완료 = %v, 기대 false", got)
	}
}

// TestOnboardingCompletedSaveTrue는 true 저장 후 조회가 true인지 확인한다.
func TestOnboardingCompletedSaveTrue(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	var original []byte
	rowExisted := pool.QueryRow(ctx,
		"SELECT value FROM setting WHERE key = 'onboardingCompleted'").Scan(&original) == nil
	t.Cleanup(func() {
		if rowExisted {
			_, _ = pool.Exec(ctx,
				"UPDATE setting SET value = $1 WHERE key = 'onboardingCompleted'", original)
		} else {
			_, _ = pool.Exec(ctx,
				"DELETE FROM setting WHERE key = 'onboardingCompleted'")
		}
	})

	rec := putCompleted(t, h, `{"onboarding":{"completed":true}}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200 (본문: %s)", rec.Code, rec.Body.String())
	}
	if got := getCompleted(t, h); !got {
		t.Errorf("저장 후 완료 = %v, 기대 true", got)
	}

	// 점 표기 평탄 키도 같은 키에 쓰인다 (지시 18-3 — 두 표기 병행).
	rec = putCompleted(t, h, `{"onboarding.completed":false}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("점 표기 상태 = %d, 기대 200", rec.Code)
	}
	if got := getCompleted(t, h); got {
		t.Errorf("점 표기 저장 후 완료 = %v, 기대 false", got)
	}
}

// TestOnboardingCompletedRejectsNonBool은 불리언 아닌 값이 거부되는지 확인한다 (지시 50 D-39).
func TestOnboardingCompletedRejectsNonBool(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	var original []byte
	rowExisted := pool.QueryRow(ctx,
		"SELECT value FROM setting WHERE key = 'onboardingCompleted'").Scan(&original) == nil
	t.Cleanup(func() {
		if rowExisted {
			_, _ = pool.Exec(ctx,
				"UPDATE setting SET value = $1 WHERE key = 'onboardingCompleted'", original)
		} else {
			_, _ = pool.Exec(ctx,
				"DELETE FROM setting WHERE key = 'onboardingCompleted'")
		}
	})

	// 문자열·숫자·null·배열은 모두 거부한다.
	for _, body := range []string{
		`{"onboarding":{"completed":"true"}}`,
		`{"onboarding":{"completed":1}}`,
		`{"onboarding":{"completed":null}}`,
		`{"onboarding":{"completed":[]}}`,
	} {
		rec := putCompleted(t, h, body)
		if rec.Code != http.StatusUnprocessableEntity {
			t.Errorf("본문 %s 상태 = %d, 기대 422", body, rec.Code)
			continue
		}
		problemType(t, rec)
	}

	// 거부된 요청은 값을 바꾸지 않는다.
	if got := getCompleted(t, h); got {
		t.Errorf("거부 후 완료 = %v, 원래 값 그대로여야 함", got)
	}
}

// TestOnboardingCompletedToggleBack은 true → false 되돌림이 허용되는지 확인한다 (지시 50 D-39).
// 설정 화면의 '온보딩 다시 보기'가 이 경로다.
func TestOnboardingCompletedToggleBack(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	var original []byte
	rowExisted := pool.QueryRow(ctx,
		"SELECT value FROM setting WHERE key = 'onboardingCompleted'").Scan(&original) == nil
	t.Cleanup(func() {
		if rowExisted {
			_, _ = pool.Exec(ctx,
				"UPDATE setting SET value = $1 WHERE key = 'onboardingCompleted'", original)
		} else {
			_, _ = pool.Exec(ctx,
				"DELETE FROM setting WHERE key = 'onboardingCompleted'")
		}
	})

	// true → 조회 true
	if rec := putCompleted(t, h, `{"onboarding":{"completed":true}}`); rec.Code != http.StatusOK {
		t.Fatalf("true 저장 상태 = %d, 기대 200", rec.Code)
	}
	if got := getCompleted(t, h); !got {
		t.Errorf("true 저장 후 완료 = %v, 기대 true", got)
	}

	// false → 조회 false (되돌림)
	if rec := putCompleted(t, h, `{"onboarding":{"completed":false}}`); rec.Code != http.StatusOK {
		t.Fatalf("false 저장 상태 = %d, 기대 200", rec.Code)
	}
	if got := getCompleted(t, h); got {
		t.Errorf("되돌림 후 완료 = %v, 기대 false", got)
	}
}

// TestOnboardingCompletedUpsertWithoutSeed는 시드 행이 없어도 저장이 유실되지 않는지 확인한다.
// 지시 50 D-39 — 오래된 DB(시드 마이그레이션 이전)에서도 저장돼야 한다.
func TestOnboardingCompletedUpsertWithoutSeed(t *testing.T) {
	h, pool := setup(t)
	ctx := context.Background()

	var original []byte
	rowExisted := pool.QueryRow(ctx,
		"SELECT value FROM setting WHERE key = 'onboardingCompleted'").Scan(&original) == nil
	t.Cleanup(func() {
		if rowExisted {
			_, _ = pool.Exec(ctx,
				"UPDATE setting SET value = $1 WHERE key = 'onboardingCompleted'", original)
		} else {
			_, _ = pool.Exec(ctx,
				"DELETE FROM setting WHERE key = 'onboardingCompleted'")
		}
	})

	// 행을 지운다 — 시드 없는 상태.
	_, _ = pool.Exec(ctx, "DELETE FROM setting WHERE key = 'onboardingCompleted'")

	rec := putCompleted(t, h, `{"onboarding":{"completed":true}}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("상태 = %d, 기대 200", rec.Code)
	}
	var resp struct {
		Updated int `json:"updated"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	if resp.Updated < 1 {
		t.Errorf("업데이트 수 = %d, 기대 1 이상 — 시드 없는 저장", resp.Updated)
	}
	if got := getCompleted(t, h); !got {
		t.Errorf("시드 없는 저장 후 완료 = %v, 기대 true", got)
	}
}
