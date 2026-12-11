// Package term owns the shells: one PTY per pane, streamed to the frontend
// as application events. Nothing here knows about tabs or splits; those are
// frontend concepts layered over pane IDs.
//
// Output is coalesced on a short ticker before it crosses the IPC boundary:
// one event per frame instead of one per read keeps heavy output (cat, yes,
// build logs) from flooding the webview. Data is base64 so the JSON stays
// cheap (no \u001b-style escaping of every control byte) and binary-safe
// (UTF-8 sequences split across reads survive; xterm.js decodes them).
package term

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/creack/pty"

	"vert/internal/config"
)

// Event is one frame on the "vert:term" application event. Data is base64.
type Event struct {
	ID     string `json:"id"`
	Data   string `json:"data,omitempty"`
	Closed bool   `json:"closed,omitempty"`
}

// flushInterval bounds added output latency at one small frame; interactive
// echo stays well inside a display frame while bulk output batches hard.
const flushInterval = 8 * time.Millisecond

type session struct {
	mu   sync.Mutex
	ptmx *os.File
	pid  int
	buf  []byte
	done chan struct{}
	// window owns this pane: output goes only to that webview so a second
	// window does not pay for the first window's bulk output.
	window string
	// slow is set while a slow paste is feeding this pane, so a second one
	// is refused instead of interleaving two streams.
	slow bool
}

// Service is the Wails-bound terminal API.
type Service struct {
	mu       sync.RWMutex
	sessions map[string]*session
	emit     func(windowID string, name string, data any)
}

// New builds a service that streams output through emit, tagged with the
// window that owns the pane.
func New(emit func(windowID string, name string, data any)) *Service {
	return &Service{sessions: make(map[string]*session), emit: emit}
}

// Start spawns a login shell for pane id, in cwd if it is a live directory
// ("" or a vanished saved directory falls back to home). Starting an
// already-live pane is a no-op so a remounted frontend never double-spawns.
func (s *Service) Start(id string, rows, cols int, cwd, windowID string) error {
	id = strings.TrimSpace(id)
	if id == "" {
		return errors.New("pane id is required")
	}
	s.mu.RLock()
	existing := s.sessions[id]
	s.mu.RUnlock()
	if existing != nil {
		return nil
	}
	if rows < 1 {
		rows = 24
	}
	if cols < 1 {
		cols = 80
	}
	if cwd != "" {
		if st, err := os.Stat(cwd); err != nil || !st.IsDir() || !filepath.IsAbs(cwd) {
			cwd = ""
		}
	}
	if cwd == "" {
		cwd = homeDir()
	}
	// Terminal emulator: intentionally launch the user's configured login shell.
	// nosemgrep: go.lang.security.audit.dangerous-exec-command.dangerous-exec-command
	cmd := exec.Command(shell(), "-l")
	cmd.Dir = cwd
	cmd.Env = environment(os.Environ())
	ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{Rows: uint16(rows), Cols: uint16(cols)})
	if err != nil {
		return err
	}
	s.mu.Lock()
	if _, exists := s.sessions[id]; exists {
		s.mu.Unlock()
		_ = ptmx.Close()
		return nil
	}
	sess := &session{ptmx: ptmx, pid: cmd.Process.Pid, done: make(chan struct{}), window: windowID}
	s.sessions[id] = sess
	s.mu.Unlock()
	go s.readLoop(id, sess)
	go s.flushLoop(id, sess)
	return nil
}

// CWD reports a live pane's working directory, read from the shell process
// itself so it is accurate without any shell integration. "" when unknown.
func (s *Service) CWD(id string) string {
	s.mu.RLock()
	sess := s.sessions[id]
	s.mu.RUnlock()
	if sess == nil {
		return ""
	}
	return processCWD(sess.pid)
}

// processCWD: /proc on Linux; lsof on macOS (no /proc, and cgo proc_pidinfo
// is not worth the platform code for a once-per-save lookup).
func processCWD(pid int) string {
	if pid <= 0 {
		return ""
	}
	if runtime.GOOS == "linux" {
		if p, err := os.Readlink(fmt.Sprintf("/proc/%d/cwd", pid)); err == nil {
			return p
		}
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "lsof", "-a", "-p", strconv.Itoa(pid), "-d", "cwd", "-Fn").Output()
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(out), "\n") {
		if strings.HasPrefix(line, "n/") {
			return strings.TrimPrefix(line, "n")
		}
	}
	return ""
}

// readLoop drains the PTY into the session buffer until it closes, then
// reports the exit. A 32KB read buffer keeps syscall count down under load.
func (s *Service) readLoop(id string, sess *session) {
	buf := make([]byte, 32768)
	for {
		n, err := sess.ptmx.Read(buf)
		if n > 0 {
			sess.mu.Lock()
			sess.buf = append(sess.buf, buf[:n]...)
			sess.mu.Unlock()
		}
		if err != nil {
			break
		}
	}
	close(sess.done)
	s.mu.Lock()
	// Only drop our own session: a fast close/restart may already have a new
	// one registered under the same id.
	if s.sessions[id] == sess {
		delete(s.sessions, id)
	}
	s.mu.Unlock()
	_ = sess.ptmx.Close()
	s.flush(id, sess) // drain the tail before the exit frame
	s.emit(sess.window, "vert:term", Event{ID: id, Closed: true})
}

// flushLoop emits whatever the read loop has accumulated, once per interval.
func (s *Service) flushLoop(id string, sess *session) {
	ticker := time.NewTicker(flushInterval)
	defer ticker.Stop()
	for {
		select {
		case <-sess.done:
			return
		case <-ticker.C:
			s.flush(id, sess)
		}
	}
}

// flush swaps the buffer out under the lock and emits it as one base64 frame.
func (s *Service) flush(id string, sess *session) {
	sess.mu.Lock()
	if len(sess.buf) == 0 {
		sess.mu.Unlock()
		return
	}
	data := sess.buf
	sess.buf = nil
	sess.mu.Unlock()
	s.emit(sess.window, "vert:term", Event{
		ID:   id,
		Data: base64.StdEncoding.EncodeToString(data),
	})
}

// Write sends keystrokes to a pane's shell.
func (s *Service) Write(id, data string) error {
	s.mu.RLock()
	sess := s.sessions[id]
	s.mu.RUnlock()
	if sess == nil {
		return errors.New("pane not found")
	}
	sess.mu.Lock()
	defer sess.mu.Unlock()
	_, err := io.WriteString(sess.ptmx, data)
	return err
}

// WriteSlow feeds a paste to a pane's shell in chunks with a pause between
// them, for links that drop or garble data arriving as one burst (serial
// consoles, slow serial REPLs). delayMS is the pause between chunks; chunk is
// the number of bytes per write, adjusted so a chunk never splits a UTF-8
// sequence. It blocks until every chunk is written, so a Wails call runs it
// on its own goroutine; closing the pane ends it early.
func (s *Service) WriteSlow(id, data string, delayMS, chunk int) error {
	if delayMS < 0 {
		delayMS = 0
	}
	if delayMS > 2000 {
		delayMS = 2000
	}
	if chunk < 1 {
		chunk = 16
	}
	if chunk > 4096 {
		chunk = 4096
	}

	s.mu.RLock()
	sess := s.sessions[id]
	s.mu.RUnlock()
	if sess == nil {
		return errors.New("pane not found")
	}

	sess.mu.Lock()
	if sess.slow {
		sess.mu.Unlock()
		return errors.New("a slow paste is already running in this pane")
	}
	sess.slow = true
	sess.mu.Unlock()
	defer func() {
		sess.mu.Lock()
		sess.slow = false
		sess.mu.Unlock()
	}()

	for len(data) > 0 {
		n := chunk
		if n >= len(data) {
			n = len(data)
		} else {
			// End the chunk on a rune boundary: half a UTF-8 character
			// would be mojibake at the far end of a serial link.
			for n < len(data) && !utf8.RuneStart(data[n]) {
				n++
			}
		}
		sess.mu.Lock()
		_, err := io.WriteString(sess.ptmx, data[:n])
		sess.mu.Unlock()
		if err != nil {
			// A closed pane (window/tab closed mid-paste) is not a failure
			// worth a notice: the paste simply has nowhere to go.
			s.mu.RLock()
			gone := s.sessions[id] != sess
			s.mu.RUnlock()
			if gone {
				return nil
			}
			return err
		}
		data = data[n:]
		if len(data) > 0 && delayMS > 0 {
			time.Sleep(time.Duration(delayMS) * time.Millisecond)
		}
	}
	return nil
}

// Resize tells the shell its pane changed size.
func (s *Service) Resize(id string, rows, cols int) error {
	if rows < 1 || cols < 1 {
		return errors.New("terminal size must be positive")
	}
	s.mu.RLock()
	sess := s.sessions[id]
	s.mu.RUnlock()
	if sess == nil {
		return errors.New("pane not found")
	}
	return pty.Setsize(sess.ptmx, &pty.Winsize{Rows: uint16(rows), Cols: uint16(cols)})
}

// Close ends a pane's shell. Closing an unknown pane is a no-op.
func (s *Service) Close(id string) error {
	s.mu.Lock()
	sess := s.sessions[id]
	delete(s.sessions, id)
	s.mu.Unlock()
	if sess == nil {
		return nil
	}
	return sess.ptmx.Close()
}

// CloseWindow ends every pane owned by a window that is going away. Without
// this the shells would outlive the window that could show them.
func (s *Service) CloseWindow(windowID string) {
	if windowID == "" {
		return
	}
	s.mu.Lock()
	var doomed []*session
	for id, sess := range s.sessions {
		if sess.window == windowID {
			doomed = append(doomed, sess)
			delete(s.sessions, id)
		}
	}
	s.mu.Unlock()
	for _, sess := range doomed {
		_ = sess.ptmx.Close()
	}
}

// CloseAll ends every shell, for shutdown.
func (s *Service) CloseAll() {
	s.mu.Lock()
	sessions := make([]*session, 0, len(s.sessions))
	for id, sess := range s.sessions {
		sessions = append(sessions, sess)
		delete(s.sessions, id)
	}
	s.mu.Unlock()
	for _, sess := range sessions {
		_ = sess.ptmx.Close()
	}
}

// shell prefers the configured shell, then $SHELL, then /bin/sh.
func shell() string {
	if cfg, err := config.Load(); err == nil && cfg.Shell != "" {
		return cfg.Shell
	}
	if sh := os.Getenv("SHELL"); sh != "" {
		return sh
	}
	return "/bin/sh"
}

func homeDir() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return "."
	}
	return home
}

// environment keeps the inherited env but pins the terminal capabilities, so
// programs inside vert see a known-good xterm regardless of the host terminal.
func environment(env []string) []string {
	result := make([]string, 0, len(env)+2)
	for _, entry := range env {
		if strings.HasPrefix(entry, "TERM=") || strings.HasPrefix(entry, "COLORTERM=") {
			continue
		}
		result = append(result, entry)
	}
	return append(result, "TERM=xterm-256color", "COLORTERM=truecolor")
}
