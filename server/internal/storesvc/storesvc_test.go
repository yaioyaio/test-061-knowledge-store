package storesvc

import (
	"testing"
)

// TestValidState는 상태 문자열 검증을 검증한다.
func TestValidState(t *testing.T) {
	valid := []string{StateRunning, StateStopped, StateArchived, StateError}
	for _, s := range valid {
		if !validState(s) {
			t.Errorf("유효한 상태 거부: %s", s)
		}
	}

	invalid := []string{"", "RUNNING", "running ", "dead", "unknown"}
	for _, s := range invalid {
		if validState(s) {
			t.Errorf("유효하지 않은 상태 수용: %q", s)
		}
	}
}

// TestHasPrefix는 접두사 확인 헬퍼를 검증한다.
func TestHasPrefix(t *testing.T) {
	if !hasPrefix("hello world", "hello") {
		t.Error("접두사 미확인")
	}
	if hasPrefix("hello", "world") {
		t.Error("잘못된 접두사 확인")
	}
}

// TestNewDefaults는 기본값을 검증한다.
func TestNewDefaults(t *testing.T) {
	svc := New(nil, "", "")

	if svc.storeDir != "stores" {
		t.Errorf("기본 storeDir = %q, 기대 \"stores\"", svc.storeDir)
	}
	if svc.relateBin != "relate" {
		t.Errorf("기본 relateBin = %q, 기대 \"relate\"", svc.relateBin)
	}
}

// TestNewWithValues는 명시값을 검증한다.
func TestNewWithValues(t *testing.T) {
	svc := New(nil, "/custom/stores", "/usr/bin/relate")

	if svc.storeDir != "/custom/stores" {
		t.Errorf("storeDir = %q", svc.storeDir)
	}
	if svc.relateBin != "/usr/bin/relate" {
		t.Errorf("relateBin = %q", svc.relateBin)
	}
}

// TestAssumeRunningPID는 현재 프로세스 PID를 반환하는지 검증한다.
func TestAssumeRunningPID(t *testing.T) {
	svc := New(nil, "", "")
	pid := svc.assumeRunningPID()

	if pid <= 0 {
		t.Errorf("PID = %d, 양수 기대", pid)
	}
}
