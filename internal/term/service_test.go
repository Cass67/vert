package term

import (
	"encoding/base64"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

// Login shells can inject escape sequences (prompt colors, VTE/shell
// integration OSC) anywhere, including right before command output, and
// bracketed-paste leaves bare CRs. Strip both so assertions see plain lines.
var escSeq = regexp.MustCompile(`\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[a-zA-Z]`)

func plain(s string) string {
	return strings.ReplaceAll(escSeq.ReplaceAllString(s, ""), "\r", "")
}

// One runnable check of the full pane lifecycle: spawn in a chosen directory,
// input, coalesced base64 output, live cwd, resize, close.
func TestPaneLifecycle(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home) // no user config: defaults, $SHELL below
	t.Setenv("SHELL", "/bin/sh")
	// Temp dirs can be symlinked (/var → /private/var on macOS); compare the
	// resolved path, which is what /proc and lsof report.
	home, err := filepath.EvalSymlinks(home)
	if err != nil {
		t.Fatalf("eval home: %v", err)
	}

	type frame struct {
		window string
		event  Event
	}
	events := make(chan frame, 256)
	s := New(func(windowID, _ string, data any) {
		events <- frame{windowID, data.(Event)}
	})

	if err := s.Start("p1", 24, 80, "", "w2"); err != nil {
		t.Fatalf("start: %v", err)
	}
	if err := s.Start("p1", 24, 80, "", "w2"); err != nil { // idempotent
		t.Fatalf("re-start: %v", err)
	}
	if got := s.CWD("p1"); got != home {
		t.Fatalf("live cwd = %q, want %q", got, home)
	}
	if err := s.Write("p1", "echo vert-ok\n"); err != nil {
		t.Fatalf("write: %v", err)
	}
	deadline := time.After(10 * time.Second)
	var out strings.Builder
	// The leading \n rules out the input echo, so this only matches once the
	// shell's real output arrives.
	for !strings.Contains(plain(out.String()), "\nvert-ok\n") {
		select {
		case f := <-events:
			if f.window != "w2" {
				t.Fatalf("event for wrong window: %q", f.window)
			}
			ev := f.event
			if ev.ID != "p1" {
				t.Fatalf("event for wrong pane: %q", ev.ID)
			}
			raw, err := base64.StdEncoding.DecodeString(ev.Data)
			if err != nil {
				t.Fatalf("bad base64 frame: %v", err)
			}
			out.Write(raw)
		case <-deadline:
			t.Fatalf("timed out waiting for echo; got %q", out.String())
		}
	}
	if err := s.Resize("p1", 30, 100); err != nil {
		t.Fatalf("resize: %v", err)
	}
	if err := s.Close("p1"); err != nil {
		t.Fatalf("close: %v", err)
	}
	if err := s.Close("p1"); err != nil { // idempotent
		t.Fatalf("re-close: %v", err)
	}
	if err := s.Write("p1", "x"); err == nil {
		t.Fatal("write after close should fail")
	}
}

// A pane started in a directory lives there; a vanished saved directory must
// not fail the spawn.
func TestStartInDirectory(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("SHELL", "/bin/sh")
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatalf("eval dir: %v", err)
	}

	s := New(func(_, _ string, _ any) {})
	if err := s.Start("p1", 24, 80, dir, ""); err != nil {
		t.Fatalf("start in dir: %v", err)
	}
	if got := s.CWD("p1"); got != dir {
		t.Fatalf("cwd = %q, want %q", got, dir)
	}
	if err := s.Start("p2", 24, 80, filepath.Join(dir, "gone"), ""); err != nil {
		t.Fatalf("start in missing dir should fall back, got: %v", err)
	}
	if got := s.CWD("p2"); got == dir || got == "" {
		t.Fatalf("fallback cwd = %q", got)
	}
	_ = s.Close("p1")
	_ = s.Close("p2")
}

// Bulk output must arrive complete and in order through the coalescer, and
// with far fewer frames than a naive one-event-per-read would produce.
func TestBulkOutputCoalesced(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("SHELL", "/bin/sh")

	events := make(chan Event, 4096)
	s := New(func(_ string, _ string, data any) { events <- data.(Event) })
	if err := s.Start("p1", 24, 80, "", ""); err != nil {
		t.Fatalf("start: %v", err)
	}
	defer func() { _ = s.Close("p1") }()

	// ~110KB of output: seq 1 20000 prints numbers 1..20000, one per line.
	if err := s.Write("p1", "seq 1 20000\n"); err != nil {
		t.Fatalf("write: %v", err)
	}
	deadline := time.After(15 * time.Second)
	var out strings.Builder
	frames := 0
	// The 19999→20000 adjacency only exists in the real output, not the
	// echoed command line.
	for !strings.Contains(plain(out.String()), "\n19999\n20000\n") {
		select {
		case ev := <-events:
			raw, err := base64.StdEncoding.DecodeString(ev.Data)
			if err != nil {
				t.Fatalf("bad base64 frame: %v", err)
			}
			out.Write(raw)
			frames++
		case <-deadline:
			t.Fatalf("timed out; got %d bytes in %d frames", out.Len(), frames)
		}
	}
	if frames > 200 {
		t.Fatalf("output not coalesced: %d frames for 110KB", frames)
	}
}

// Slow paste must actually pace the writes (a serial link needs the pauses,
// not just smaller writes), and must refuse to interleave a second stream.
func TestWriteSlowPacesChunks(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("SHELL", "/bin/sh")

	s := New(func(_, _ string, _ any) {})
	if err := s.Start("p1", 24, 80, "", ""); err != nil {
		t.Fatalf("start: %v", err)
	}
	defer func() { _ = s.Close("p1") }()

	// 8 chunks of 4 bytes with 40ms gaps: ~280ms of pacing.
	start := time.Now()
	if err := s.WriteSlow("p1", strings.Repeat("abcd", 8), 40, 4); err != nil {
		t.Fatalf("slow paste: %v", err)
	}
	if elapsed := time.Since(start); elapsed < 200*time.Millisecond {
		t.Fatalf("slow paste finished in %v — writes were not paced", elapsed)
	}

	done := make(chan error, 1)
	go func() { done <- s.WriteSlow("p1", strings.Repeat("x", 64), 20, 4) }()
	time.Sleep(40 * time.Millisecond)
	if err := s.WriteSlow("p1", "y", 20, 4); err == nil {
		t.Fatal("a second slow paste should be refused while one runs")
	}
	if err := <-done; err != nil {
		t.Fatalf("first slow paste: %v", err)
	}
}

// Closing a window must take its own shells with it and leave the other
// window's panes running.
func TestCloseWindowEndsOnlyItsPanes(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("SHELL", "/bin/sh")

	s := New(func(_, _ string, _ any) {})
	for _, pane := range []struct{ id, window string }{
		{"a1", "w1"},
		{"a2", "w1"},
		{"b1", "w2"},
	} {
		if err := s.Start(pane.id, 24, 80, "", pane.window); err != nil {
			t.Fatalf("start %s: %v", pane.id, err)
		}
	}

	s.CloseWindow("w1")

	for _, id := range []string{"a1", "a2"} {
		if err := s.Write(id, "x"); err == nil {
			t.Fatalf("%s should be gone with its window", id)
		}
	}
	if err := s.Write("b1", "echo ok\n"); err != nil {
		t.Fatalf("other window's pane should survive: %v", err)
	}
	s.CloseWindow("") // no window id: nothing to do
	if err := s.Write("b1", "echo ok\n"); err != nil {
		t.Fatalf("empty window id should not close panes: %v", err)
	}
	_ = s.Close("b1")
}

func TestRestartAfterExit(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("SHELL", "/bin/sh")
	events := make(chan Event, 256)
	s := New(func(_, _ string, data any) { events <- data.(Event) })
	defer func() { _ = s.Close("p1") }()

	if err := s.Start("p1", 24, 80, "", ""); err != nil {
		t.Fatalf("start: %v", err)
	}
	if err := s.Write("p1", "exit\n"); err != nil {
		t.Fatalf("write exit: %v", err)
	}

	waitFor := func(desc string, match func(Event) bool) {
		deadline := time.After(5 * time.Second)
		for {
			select {
			case ev, ok := <-events:
				if !ok {
					t.Fatalf("events closed while waiting for %s", desc)
				}
				if match(ev) {
					return
				}
			case <-deadline:
				t.Fatalf("timed out waiting for %s", desc)
			}
		}
	}
	waitFor("pane close", func(ev Event) bool { return ev.ID == "p1" && ev.Closed })

	if err := s.Start("p1", 24, 80, "", ""); err != nil {
		t.Fatalf("restart: %v", err)
	}
	if err := s.Write("p1", "echo restarted-ok\n"); err != nil {
		t.Fatalf("write echo: %v", err)
	}

	var out strings.Builder
	waitFor("restarted output", func(ev Event) bool {
		if ev.ID != "p1" || ev.Data == "" {
			return false
		}
		raw, err := base64.StdEncoding.DecodeString(ev.Data)
		if err != nil {
			t.Fatalf("decode frame: %v", err)
		}
		out.Write(raw)
		return strings.Contains(plain(out.String()), "\nrestarted-ok\n")
	})
}
