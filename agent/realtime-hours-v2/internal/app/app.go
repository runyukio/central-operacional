package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/runyukio/central-operacional/agent/realtime-hours-v2/internal/config"
	"github.com/runyukio/central-operacional/agent/realtime-hours-v2/internal/fileutil"
	"github.com/runyukio/central-operacional/agent/realtime-hours-v2/internal/platform"
	"github.com/runyukio/central-operacional/agent/realtime-hours-v2/internal/queue"
	"github.com/runyukio/central-operacional/agent/realtime-hours-v2/internal/secret"
	"github.com/runyukio/central-operacional/agent/realtime-hours-v2/internal/segment"

	"github.com/runyukio/central-operacional/agent/realtime-hours-v2/internal/transport"
)

const Version = "1.0.0-alpha.5"

type Runtime struct {
	Config                       config.Config
	ConfigPath                   string
	DeviceKey                    []byte
	Logger                       *log.Logger
	Queue                        queue.Queue
	Client                       transport.Client
	Hostname                     string
	User                         string
	Tracker                      *segment.Tracker
	mu                           sync.Mutex
	queueMu                      sync.Mutex
	statusMu                     sync.Mutex
	SessionManaged               bool
	startedAt                    time.Time
	heartbeatAcknowledgedAt      time.Time
	uploadRetry                  map[string]uploadRetry
	uploadNow                    func() time.Time
	openCheckpointAcknowledgedAt time.Time
	openCheckpointUpdates        chan struct{}
}

type HeartbeatPayload struct {
	SchemaVersion   int       `json:"schemaVersion"`
	AgentVersion    string    `json:"agentVersion"`
	CapturedAt      time.Time `json:"capturedAt"`
	Hostname        string    `json:"hostname"`
	WindowsUser     string    `json:"windowsUser"`
	WBLogin         string    `json:"wbLogin,omitempty"`
	SessionState    string    `json:"sessionState"`
	IdleSeconds     int       `json:"idleSeconds"`
	ActiveProcess   string    `json:"activeProcessName,omitempty"`
	CurrentType     string    `json:"currentType,omitempty"`
	CurrentDomain   string    `json:"currentDomain,omitempty"`
	DetectionMethod string    `json:"detectionMethod,omitempty"`
}

type ActivityPayload struct {
	SchemaVersion int               `json:"schemaVersion"`
	AgentVersion  string            `json:"agentVersion"`
	CapturedAt    time.Time         `json:"capturedAt"`
	Hostname      string            `json:"hostname"`
	WindowsUser   string            `json:"windowsUser"`
	WBLogin       string            `json:"wbLogin,omitempty"`
	Records       []segment.Segment `json:"records"`
}

type DiagnoseResult struct {
	Success       bool            `json:"success"`
	AgentVersion  string          `json:"agentVersion"`
	ConfigPath    string          `json:"configPath"`
	Hostname      string          `json:"hostname"`
	WindowsUser   string          `json:"windowsUser"`
	Foreground    string          `json:"foreground"`
	Context       segment.Context `json:"context"`
	QueueCounts   map[string]int  `json:"queueCounts"`
	StateDir      string          `json:"stateDir"`
	DeviceID      string          `json:"deviceId"`
	CredentialOK  bool            `json:"credentialOk"`
	DiagnosticUTC time.Time       `json:"diagnosticUtc"`
	Error         string          `json:"error,omitempty"`
}

func New(cfg config.Config, configPath string) (*Runtime, error) {
	hostname, _ := os.Hostname()
	user := strings.TrimSpace(cfg.WindowsUser)
	if user == "" {
		user = strings.TrimSpace(os.Getenv("USERNAME"))
	}
	if user == "" {
		user = strings.TrimSpace(os.Getenv("USER"))
	}
	key, err := secret.ReadAndUnprotect(cfg.SecretFile)
	if err != nil {
		return nil, err
	}
	if len(key) < 32 {
		return nil, fmt.Errorf("device secret must contain at least 32 bytes")
	}
	if strings.TrimSpace(cfg.DeviceID) == "" {
		return nil, fmt.Errorf("deviceId is not configured")
	}
	for _, dir := range []string{cfg.StateDir, cfg.QueueDir, cfg.FailedDir, cfg.LogDir} {
		if err := os.MkdirAll(dir, 0o770); err != nil {
			return nil, fmt.Errorf("create runtime directory %s: %w", dir, err)
		}
	}
	logFile, err := os.OpenFile(filepath.Join(cfg.LogDir, "agent-v2.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o660)
	if err != nil {
		return nil, fmt.Errorf("open log: %w", err)
	}
	logger := log.New(logFile, "", log.Ldate|log.Ltime|log.LUTC|log.Lmicroseconds)
	return &Runtime{
		Config:     cfg,
		ConfigPath: configPath,
		DeviceKey:  key,
		Logger:     logger,
		Queue:      queue.Queue{Root: cfg.QueueDir, FailedDir: cfg.FailedDir},
		Client: transport.Client{
			BaseURL:  cfg.BaseURL,
			DeviceID: cfg.DeviceID,
			Secret:   key,
		},
		Hostname:  hostname,
		User:      strings.ToLower(user),
		startedAt: time.Now().UTC(),
		Tracker:   segment.New(time.Duration(cfg.MaxSegmentSeconds) * time.Second),
	}, nil
}

func (r *Runtime) RunDaemon(ctx context.Context) error {
	if r.SessionManaged && !platform.SessionActive() {
		return nil
	}
	r.Logger.Printf("agent %s started in session %d", Version, platform.SessionID())
	sampleTicker := time.NewTicker(time.Duration(r.Config.SampleIntervalSeconds) * time.Second)
	heartbeatTicker := time.NewTicker(time.Duration(r.Config.HeartbeatIntervalSeconds) * time.Second)
	uploadTicker := time.NewTicker(time.Duration(r.Config.UploadIntervalSeconds) * time.Second)
	defer sampleTicker.Stop()
	defer heartbeatTicker.Stop()
	defer uploadTicker.Stop()
	workerCtx, stopWorker := context.WithCancel(ctx)
	pending := make(chan struct{}, 1)
	workerDone := make(chan struct{})
	requestUpload := func() {
		select {
		case pending <- struct{}{}:
		default:
		}
	}
	go func() {
		defer close(workerDone)
		for {
			select {
			case <-workerCtx.Done():
				return
			case <-pending:
				if err := r.flush(workerCtx, "heartbeat"); err != nil {
					r.Logger.Printf("heartbeat retry pending: %v", err)
				}

			}
		}
	}()
	lastContext := segment.Context{Type: segment.TypeUnknown}
	var lastObservation time.Time
	defer func() {
		stopWorker()
		<-workerDone
		_ = r.enqueueOfflineHeartbeat(time.Now().UTC())
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = r.flush(shutdown, "heartbeat")
		r.writeStatus(lastObservation)
	}()
	observe := func() {
		now := time.Now().UTC()
		current, err := r.SampleContext(now)
		if err != nil {
			r.Logger.Printf("sample context error: %v", err)
			return
		}
		lastContext, lastObservation = current, now
		r.writeStatus(now)
	}
	observe()
	_ = r.enqueueHeartbeat(lastContext, time.Now().UTC())
	requestUpload()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-sampleTicker.C:
			if r.SessionManaged && !platform.SessionActive() {
				return nil
			}
			observe()
		case <-heartbeatTicker.C:
			if r.SessionManaged && !platform.SessionActive() {
				return nil
			}
			observe()
			_ = r.enqueueHeartbeat(lastContext, time.Now().UTC())
		case <-uploadTicker.C:
			requestUpload()

		}
	}
}

// Persist only observed time. Sleep, hibernation and a suspended process must
// never extend the previous website's interval across an unobserved gap.
func observedSegments(tracker *segment.Tracker, current segment.Context, previous, now time.Time, gap time.Duration) []segment.Segment {
	var records []segment.Segment
	if gap < 10*time.Second {
		gap = 10 * time.Second
	}
	if !previous.IsZero() && now.Sub(previous) > gap {
		if closed := tracker.Flush(previous); closed != nil {
			records = append(records, *closed)
		}
	}
	records = append(records, tracker.Update(current, now)...)
	if snapshot := tracker.Snapshot(now); snapshot != nil {
		records = append(records, *snapshot)
	}
	return records
}

func (r *Runtime) writeStatus(observed time.Time) {
	if r.Config.StatusFile == "" {
		return
	}
	r.statusMu.Lock()
	acknowledged := r.heartbeatAcknowledgedAt
	r.statusMu.Unlock()
	value := struct {
		AgentVersion                        string    `json:"agentVersion"`
		WindowsUser                         string    `json:"windowsUser"`
		DeviceID                            string    `json:"deviceId"`
		PID                                 int       `json:"pid"`
		SessionID                           uint32    `json:"sessionId"`
		StartedAt                           time.Time `json:"startedAt"`
		LastSampleAt                        time.Time `json:"lastSampleAt"`
		LastHeartbeatAckAt                  time.Time `json:"lastHeartbeatAckAt"`
		EnrolledAt                          string    `json:"enrolledAt"`
		ConfigPath                          string    `json:"configPath"`
		StateDir                            string    `json:"stateDir"`
		CredentialOK                        bool      `json:"credentialOk"`
		SampleIntervalSeconds               int       `json:"sampleIntervalSeconds"`
		HeartbeatIntervalSeconds            int       `json:"heartbeatIntervalSeconds"`
		UploadIntervalSeconds               int       `json:"uploadIntervalSeconds"`
		OpenCheckpointUploadIntervalSeconds int       `json:"openCheckpointUploadIntervalSeconds"`
	}{
		AgentVersion: Version, WindowsUser: r.User, DeviceID: r.Config.DeviceID,
		PID: os.Getpid(), SessionID: platform.SessionID(), StartedAt: r.startedAt,
		LastSampleAt: observed, LastHeartbeatAckAt: acknowledged, EnrolledAt: r.Config.EnrolledAt,
		ConfigPath: r.ConfigPath, StateDir: r.Config.StateDir, CredentialOK: len(r.DeviceKey) >= 32,
		SampleIntervalSeconds:               r.Config.SampleIntervalSeconds,
		HeartbeatIntervalSeconds:            r.Config.HeartbeatIntervalSeconds,
		UploadIntervalSeconds:               r.Config.UploadIntervalSeconds,
		OpenCheckpointUploadIntervalSeconds: r.Config.OpenCheckpointUploadIntervalSeconds,
	}
	data, err := json.Marshal(value)
	if err == nil {
		tmp := r.Config.StatusFile + ".tmp"
		if os.WriteFile(tmp, data, 0o600) == nil {
			_ = fileutil.Replace(tmp, r.Config.StatusFile)
		}
	}
}

func (r *Runtime) enqueueOfflineHeartbeat(now time.Time) error {
	payload := HeartbeatPayload{SchemaVersion: 2, AgentVersion: Version, CapturedAt: now, Hostname: r.Hostname, WindowsUser: r.User, WBLogin: r.User, SessionState: "OFFLINE"}
	r.queueMu.Lock()
	defer r.queueMu.Unlock()
	_, err := r.Queue.Enqueue("heartbeat", payload)
	return err
}

func (r *Runtime) RunOnce(ctx context.Context) error {
	now := time.Now().UTC()
	current, err := r.SampleContext(now)
	if err != nil {
		return err
	}
	if err := r.enqueueHeartbeat(current, now); err != nil {
		return err
	}
	return r.flush(ctx, "heartbeat")
}

func (r *Runtime) SampleContext(now time.Time) (segment.Context, error) {
	foreground, err := platform.Snapshot()
	if err != nil {
		return segment.Context{}, err
	}
	if foreground.Locked {
		return segment.Context{Type: segment.TypeLocked, Method: "windows-session"}, nil
	}
	if foreground.IdleFor >= time.Duration(r.Config.IdleThresholdSeconds)*time.Second {
		return segment.Context{Type: segment.TypeIdle, Method: "windows-last-input"}, nil
	}
	processName := strings.ToLower(strings.TrimSpace(foreground.ProcessName))
	if processName == "" {
		return segment.Context{Type: segment.TypeUnknown, Method: "foreground-process"}, nil
	}
	return segment.Context{Type: segment.TypeApp, Application: processName, Method: "foreground-process"}, nil
}

func (r *Runtime) Diagnose() DiagnoseResult {
	result := DiagnoseResult{
		Success:       true,
		AgentVersion:  Version,
		ConfigPath:    r.ConfigPath,
		Hostname:      r.Hostname,
		WindowsUser:   r.User,
		StateDir:      r.Config.StateDir,
		DeviceID:      r.Config.DeviceID,
		CredentialOK:  len(r.DeviceKey) >= 32,
		DiagnosticUTC: time.Now().UTC(),
		QueueCounts:   map[string]int{},
	}
	foreground, err := platform.Snapshot()
	if err != nil {
		result.Success = false
		result.Error = err.Error()
		return result
	}
	result.Foreground = foreground.ProcessName
	ctx, err := r.SampleContext(time.Now().UTC())
	if err != nil {
		result.Success = false
		result.Error = err.Error()
		return result
	}
	result.Context = ctx
	for _, kind := range []string{"heartbeat", "activity"} {
		items, listErr := r.Queue.List(kind, 10_000)
		if listErr != nil {
			result.Success = false
			result.Error = listErr.Error()
			return result
		}
		result.QueueCounts[kind] = len(items)
	}
	return result
}

func presenceProcessSignal(name string) string {
	name = strings.ToLower(strings.TrimSpace(name))
	if name == "" {
		return ""
	}
	name = strings.TrimSuffix(filepath.Base(strings.ReplaceAll(name, "\\", "/")), ".exe")
	if name == "lockapp" || name == "logonui" {
		return "lockapp"
	}
	return "foreground"
}

func (r *Runtime) enqueueHeartbeat(current segment.Context, now time.Time) error {
	r.queueMu.Lock()
	defer r.queueMu.Unlock()
	foreground, _ := platform.Snapshot()
	stateValue := "ACTIVE"
	if current.Type == segment.TypeLocked {
		stateValue = "LOCKED"
	} else if current.Type == segment.TypeIdle {
		stateValue = "IDLE"
	}
	payload := HeartbeatPayload{
		SchemaVersion: 2,
		AgentVersion:  Version,
		CapturedAt:    now.UTC(),
		Hostname:      r.Hostname,
		WindowsUser:   r.User,
		WBLogin:       r.User,
		SessionState:  stateValue,
		IdleSeconds:   int(foreground.IdleFor.Round(time.Second).Seconds()),
		ActiveProcess: presenceProcessSignal(foreground.ProcessName),
	}
	_, err := r.Queue.Enqueue("heartbeat", payload)
	return err
}

func (r *Runtime) enqueueActivity(records []segment.Segment) error {
	return r.enqueueObservedActivity(records, "")
}

func (r *Runtime) enqueueObservedActivity(records []segment.Segment, openEventID string) error {
	r.queueMu.Lock()
	defer r.queueMu.Unlock()
	for _, record := range records {
		payload := ActivityPayload{
			SchemaVersion: 2,
			AgentVersion:  Version,
			CapturedAt:    time.Now().UTC(),
			Hostname:      r.Hostname,
			WindowsUser:   r.User,
			WBLogin:       r.User,
			Records:       []segment.Segment{record},
		}
		path, err := r.Queue.Upsert("activity", record.EventID, payload)
		if err != nil {
			return err
		}
		if err := markOpenCheckpoint(path, record.EventID == openEventID && r.Config.OpenCheckpointUploadIntervalSeconds > 0); err != nil {
			return err
		}
	}
	return nil
}

// An upload may acknowledge an older checkpoint while sampling continues.
// Keep a newer version of the same event until the server acknowledges it.
func (r *Runtime) finishItem(kind string, item queue.Item, quarantine bool) error {
	r.queueMu.Lock()
	defer r.queueMu.Unlock()
	current, err := os.ReadFile(item.Path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if !bytes.Equal(current, item.Data) {
		return nil
	}
	if quarantine {
		if err := r.Queue.Quarantine(kind, item.Path); err != nil {
			return err
		}
		removeOpenCheckpoint(item.Path)
		return nil
	}
	if err := r.Queue.Remove(item.Path); err != nil {
		return err
	}
	removeOpenCheckpoint(item.Path)
	return nil
}
