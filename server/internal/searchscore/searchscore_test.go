package searchscore

import (
	"math"
	"testing"
	"time"
)

var now = time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)

// TestWeightsSumToOne은 가중치 합이 1.0인지 검증한다.
func TestWeightsSumToOne(t *testing.T) {
	sum := WeightConfidence + WeightRecency + WeightBucketPriority
	if math.Abs(sum-1.0) > 1e-9 {
		t.Errorf("가중치 합 = %v, 기대 1.0", sum)
	}
}

// TestExtractedBeatsInferred는 같은 조건에서 EXTRACTED가 INFERRED보다 높은지.
func TestExtractedBeatsInferred(t *testing.T) {
	base := Input{
		Confidence:      1.0,
		CreatedAt:       now,
		BucketSortOrder: 0,
		TotalBuckets:    3,
	}

	extracted := base
	extracted.ConfidenceTag = "EXTRACTED"
	inferred := base
	inferred.ConfidenceTag = "INFERRED"

	se := Compute(extracted, now)
	si := Compute(inferred, now)

	if se <= si {
		t.Errorf("EXTRACTED(%v) <= INFERRED(%v)", se, si)
	}
}

// TestRecentBeatsOld는 같은 조건에서 최신이 높은지.
func TestRecentBeatsOld(t *testing.T) {
	base := Input{
		ConfidenceTag:   "EXTRACTED",
		Confidence:      1.0,
		BucketSortOrder: 0,
		TotalBuckets:    1,
	}

	recent := base
	recent.CreatedAt = now.Add(-24 * time.Hour) // 1일 전
	old := base
	old.CreatedAt = now.Add(-120 * 24 * time.Hour) // 120일 전

	sr := Compute(recent, now)
	so := Compute(old, now)

	if sr <= so {
		t.Errorf("최신(%v) <= 오래됨(%v)", sr, so)
	}
}

// TestHigherBucketPriorityWins는 정렬 순서 높은 버킷이 우선인지.
func TestHigherBucketPriorityWins(t *testing.T) {
	base := Input{
		ConfidenceTag: "EXTRACTED",
		Confidence:    1.0,
		CreatedAt:     now,
		TotalBuckets:  3,
	}

	first := base
	first.BucketSortOrder = 0
	third := base
	third.BucketSortOrder = 2

	s1 := Compute(first, now)
	s3 := Compute(third, now)

	if s1 <= s3 {
		t.Errorf("1순위(%v) <= 3순위(%v)", s1, s3)
	}
}

// TestScoreRange는 점수가 0~1 범위인지 검증한다.
func TestScoreRange(t *testing.T) {
	cases := []Input{
		{ConfidenceTag: "EXTRACTED", Confidence: 1.0, CreatedAt: now},
		{ConfidenceTag: "INFERRED", Confidence: 0.0, CreatedAt: time.Time{}},
		{ConfidenceTag: "WEIRD", Confidence: -5, CreatedAt: now.Add(-10000 * 24 * time.Hour)},
		{ConfidenceTag: "EXTRACTED", Confidence: 99, CreatedAt: now.Add(100 * 24 * time.Hour)},
	}

	for i, c := range cases {
		s := Compute(c, now)
		if s < 0 || s > 1 {
			t.Errorf("케이스 %d: 점수 %v가 0~1 범위 밖", i, s)
		}
	}
}

// TestZeroTimeIsNeutral은 생성 시각 없으면 중립(0.5)인지.
func TestZeroTimeIsNeutral(t *testing.T) {
	in := Input{
		ConfidenceTag: "EXTRACTED",
		Confidence:    1.0,
		CreatedAt:     time.Time{},
		TotalBuckets:  1,
	}

	// 신뢰도 1.0 + 중립 0.5 + 우선순위 1.0
	// = 0.5*1.0 + 0.3*0.5 + 0.2*1.0 = 0.85
	s := Compute(in, now)
	if math.Abs(s-0.85) > 1e-9 {
		t.Errorf("점수 = %v, 기대 0.85", s)
	}
}

// TestPerfectScore는 모든 축이 최고면 1.0인지.
func TestPerfectScore(t *testing.T) {
	in := Input{
		ConfidenceTag:   "EXTRACTED",
		Confidence:      1.0,
		CreatedAt:       now,
		BucketSortOrder: 0,
		TotalBuckets:    1,
	}

	s := Compute(in, now)
	if math.Abs(s-1.0) > 1e-9 {
		t.Errorf("만점 = %v, 기대 1.0", s)
	}
}

// TestPriorityScoreEdge는 버킷 1개일 때 우선순위 1.0인지.
func TestPriorityScoreEdge(t *testing.T) {
	if s := priorityScore(0, 1); s != 1.0 {
		t.Errorf("버킷 1개 = %v, 기대 1.0", s)
	}
	if s := priorityScore(0, 0); s != 1.0 {
		t.Errorf("버킷 0개 = %v, 기대 1.0", s)
	}
}
