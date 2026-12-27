// Package searchscore는 검색 결과 재정렬 가중치를 계산한다.
// 규격: R-SEA-2 — 신뢰도·최신성·버킷 우선순위 가중치 적용.
//
// 가중치 설계:
//   - 신뢰도 (0.5): 추출된 사실 > 추론 > 모호. 검색 파사드가 이미 AMBIGUOUS를
//     제외하므로 여기서는 EXTRACTED/INFERRED 구분에 초점.
//   - 최신성 (0.3): 지수 감쇠 — 최근 30일이 최고, 오래될수록 감소.
//   - 버킷 우선순위 (0.2): 정렬 순서 기반 (sort_order가 낮을수록 우선).
package searchscore

import (
	"math"
	"time"
)

// 가중치 상수 — 합 1.0.
const (
	// WeightConfidence는 신뢰도 가중치.
	WeightConfidence = 0.5
	// WeightRecency는 최신성 가중치.
	WeightRecency = 0.3
	// WeightBucketPriority는 버킷 우선순위 가중치.
	WeightBucketPriority = 0.2
)

// 신뢰도 계수 — 태그별 가중.
const (
	confidenceExtracted = 1.0
	confidenceInferred  = 0.7
	confidenceOther     = 0.4 // 기타 태그는 최저
)

// 최신성 감쇠 상수.
const (
	// recencyHalfLifeDays는 반감기 — 30일마다 점수가 절반.
	recencyHalfLifeDays = 30.0
)

// Input은 점수 계산 입력이다.
type Input struct {
	ConfidenceTag   string    // "EXTRACTED" | "INFERRED" | 기타
	Confidence      float64   // 0.0~1.0 (노드 저장값)
	CreatedAt       time.Time // 노드 생성 시각
	BucketSortOrder int       // 버킷 정렬 순서 (0부터)
	TotalBuckets    int       // 전체 버킷 수 (정규화 기준)
}

// Compute는 종합 점수를 반환한다 (0.0~1.0).
// 계산식: 가중치 × 각 축 점수, 축 점수는 모두 0~1로 정규화.
func Compute(in Input, now time.Time) float64 {
	conf := confidenceScore(in)
	rec := recencyScore(in.CreatedAt, now)
	pri := priorityScore(in.BucketSortOrder, in.TotalBuckets)

	score := WeightConfidence*conf +
		WeightRecency*rec +
		WeightBucketPriority*pri

	// 경계 클램프
	if score > 1.0 {
		score = 1.0
	}
	if score < 0.0 {
		score = 0.0
	}
	return score
}

// confidenceScore는 신뢰도 축 점수 (0~1).
// 태그 계수와 노드 confidence 값의 곱 — 태그가 1이어도 값이 낮으면 감점.
func confidenceScore(in Input) float64 {
	var tagFactor float64
	switch in.ConfidenceTag {
	case "EXTRACTED":
		tagFactor = confidenceExtracted
	case "INFERRED":
		tagFactor = confidenceInferred
	default:
		tagFactor = confidenceOther
	}

	// 노드 confidence는 0~1 클램프 후 사용
	v := in.Confidence
	if v < 0 {
		v = 0
	}
	if v > 1 {
		v = 1
	}

	return tagFactor * v
}

// recencyScore는 최신성 축 점수 (0~1).
// 지수 감쇠: 2^(-elapsed/days/30) — 30일 반감기.
func recencyScore(createdAt, now time.Time) float64 {
	if createdAt.IsZero() {
		return 0.5 // 시각 없으면 중립
	}
	elapsed := now.Sub(createdAt).Hours() / 24
	if elapsed <= 0 {
		return 1.0 // 미래 시각(시계 오차)은 최고점
	}
	return math.Pow(2, -elapsed/recencyHalfLifeDays)
}

// priorityScore는 버킷 우선순위 축 점수 (0~1).
// 정렬 순서가 낮을수록 높음. 버킷 1개면 모두 1.0.
func priorityScore(sortOrder, totalBuckets int) float64 {
	if totalBuckets <= 1 {
		return 1.0
	}
	// sortOrder 0 → 1.0, sortOrder (n-1) → 0.0 선형
	maxOrder := float64(totalBuckets - 1)
	score := 1.0 - (float64(sortOrder) / maxOrder)
	if score < 0 {
		return 0
	}
	if score > 1 {
		return 1
	}
	return score
}
