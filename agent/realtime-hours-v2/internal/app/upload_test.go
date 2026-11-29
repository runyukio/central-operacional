package app

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/runyukio/central-operacional/agent/realtime-hours-v2/internal/queue"
	"github.com/runyukio/central-operacional/agent/realtime-hours-v2/internal/transport"
)

func TestUploadAcknowledgementAndOfflineRecovery(t *testing.T) {
	for _, tc := range []struct {
		name                 string
		status               int
		body                 string
		wantErr, quarantined bool
	}{
		{"accepted", 200, `{"success":true}`, false, false},
		{"unauthorized", 401, `{"success":false}`, true, false},
		{"refused-with-200", 200, `{"success":false}`, true, false},
		{"login-html", 200, `<html>Sign in</html>`, true, false},
		{"offline", 503, `unavailable`, true, false},
		{"throttled", 429, `retry`, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			status, body := tc.status, tc.body
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(status)
				_, _ = io.WriteString(w, body)
			}))
			defer server.Close()
			dir := t.TempDir()
			r := &Runtime{Queue: queue.Queue{Root: filepath.Join(dir, "queue"), FailedDir: filepath.Join(dir, "failed")},
				Client: transport.Client{BaseURL: server.URL, DeviceID: "test-device", Secret: []byte("01234567890123456789012345678901"), HTTPClient: server.Client()},
				Logger: log.New(io.Discard, "", 0)}
			now := time.Now().UTC()
			r.uploadNow = func() time.Time { return now }
			if _, err := r.Queue.Upsert("heartbeat", "current", map[string]bool{"ok": true}); err != nil {
				t.Fatal(err)
			}
			err := r.flush(context.Background(), "heartbeat")
			if (err != nil) != tc.wantErr {
				t.Fatalf("err=%v wantErr=%v", err, tc.wantErr)
			}
			pending, err := r.Queue.List("heartbeat", 100)
			if err != nil {
				t.Fatal(err)
			}
			retained := tc.wantErr && !tc.quarantined
			if (len(pending) == 1) != retained {
				t.Fatalf("pending=%d wantRetained=%v", len(pending), retained)
			}
			if retained {
				now = now.Add(31 * time.Second)
				status, body = 200, `{"success":true}`
				if err := r.flush(context.Background(), "heartbeat"); err != nil {
					t.Fatal(err)
				}
				pending, _ = r.Queue.List("heartbeat", 100)
				if len(pending) != 0 {
					t.Fatal("queue was not drained after recovery")
				}
			}
		})
	}
}

func TestTenPresenceSamplesUseOneUploadAndKeepTimesOnRetry(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Minute)
	calls := 0
	r, _ := uploadRuntime(t, func(w http.ResponseWriter, request *http.Request) {
		calls++
		var batch struct {
			Samples []HeartbeatPayload `json:"samples"`
		}
		if err := json.NewDecoder(request.Body).Decode(&batch); err != nil || len(batch.Samples) != 10 {
			t.Fatalf("unexpected batch: %v, %d", err, len(batch.Samples))
		}
		for i, sample := range batch.Samples {
			if !sample.CapturedAt.Equal(now.Add(time.Duration(i)*time.Minute)) || sample.ActiveProcess != "foreground" || sample.CurrentDomain != "" || sample.CurrentType != "" {
				t.Fatalf("bad sample %d", i)
			}
		}
		if calls == 1 {
			_, _ = io.WriteString(w, `{"success":true,"samplesAccepted":9}`)
			return
		}
		_, _ = io.WriteString(w, `{"success":true,"samplesAccepted":10}`)
	})
	clock := now
	r.uploadNow = func() time.Time { return clock }
	for i := 0; i < 10; i++ {
		sample := HeartbeatPayload{CapturedAt: now.Add(time.Duration(i) * time.Minute), ActiveProcess: "chrome.exe", CurrentType: "WEB", CurrentDomain: "private.test"}
		if _, err := r.Queue.Enqueue("heartbeat", sample); err != nil {
			t.Fatal(err)
		}
	}
	if err := r.flush(context.Background(), "heartbeat"); err == nil {
		t.Fatal("accepted partial acknowledgement")
	}
	clock = clock.Add(10 * time.Minute)
	if err := r.flush(context.Background(), "heartbeat"); err != nil {
		t.Fatal(err)
	}
	left, err := r.Queue.List("heartbeat", 30)
	if calls != 2 || err != nil || len(left) != 0 {
		t.Fatal("queue not acknowledged")
	}
}
