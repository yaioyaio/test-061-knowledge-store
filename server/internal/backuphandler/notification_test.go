package backuphandler

import (
	"context"
	"testing"
)

type fakeNotifier struct {
	publishes []publishCall
}

type publishCall struct {
	eventKey string
	level    string
	title    string
}

func (f *fakeNotifier) Publish(_ context.Context, eventKey, level, title string, _, _ *string, _ []byte, _ int) error {
	f.publishes = append(f.publishes, publishCall{eventKey: eventKey, level: level, title: title})
	return nil
}

func TestPublishBackupNotificationSuccess(t *testing.T) {
	notif := &fakeNotifier{}
	h := &Handler{notifier: notif, retention: 30}
	h.publishBackupNotification(context.Background(), "backup-123", true)
	if len(notif.publishes) == 0 {
		t.Fatal("알림이 발행되지 않음")
	}
	if notif.publishes[0].level != "info" {
		t.Errorf("레벨 = %s, 기대 info", notif.publishes[0].level)
	}
}

func TestPublishBackupNotificationFailure(t *testing.T) {
	notif := &fakeNotifier{}
	h := &Handler{notifier: notif, retention: 30}
	h.publishBackupNotification(context.Background(), "backup-456", false)
	if len(notif.publishes) == 0 {
		t.Fatal("알림이 발행되지 않음")
	}
	if notif.publishes[0].level != "action-required" {
		t.Errorf("레벨 = %s, 기대 action-required", notif.publishes[0].level)
	}
}
