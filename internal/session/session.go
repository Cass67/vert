// Package session persists the window's layout — tab order, names, colors,
// split trees, each pane's working directory and recent scrollback — so a
// launch can pick up where the last one left off. The frontend owns the shape;
// this package resolves live cwds from the shell processes, bounds scrollback
// and writes the file atomically.
package session

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"unicode/utf8"
)

// Tab is one saved tab. Tree is a split tree whose leaves are pane indices
// into CWDs (file form) or PaneIDs (save form, resolved by Save).
type Tab struct {
	Name    string          `json:"name"`
	Renamed bool            `json:"renamed"`
	Color   string          `json:"color"`
	Tree    json.RawMessage `json:"tree"`
	PaneIDs []string        `json:"pane_ids,omitempty"`
	CWDs    []string        `json:"cwds,omitempty"`
	// Scrollbacks aligns with CWDs: recent terminal output per pane, capped
	// so a session file never grows without bound. Optional for old files.
	Scrollbacks []string `json:"scrollbacks,omitempty"`
	ActivePane  int      `json:"active_pane"`
}

// Layout is the whole window state.
type Layout struct {
	Version   int   `json:"version"`
	ActiveTab int   `json:"active_tab"`
	Tabs      []Tab `json:"tabs"`
}

// Bounds keep a malformed or hostile layout from writing an absurd file.
const (
	maxTabs        = 100
	maxPanesPerTab = 64
	maxNameLen     = 256
	// Scrollback is bounded twice: per pane and across the whole layout. Keep
	// the tail (the most recent output) when a pane is over budget.
	maxScrollbackPerPane = 256 << 10 // 256 KiB
	maxScrollbackTotal   = 4 << 20   // 4 MiB
)

// Service is the Wails-bound session API.
type Service struct {
	mu sync.Mutex

	// CWD resolves a live pane's working directory. Wired by main to the
	// terminal service, which owns the shell processes.
	CWD func(id string) string
}

// NewService builds an empty session service.
func NewService() *Service { return &Service{} }

// Path is where the session lives, next to the config file.
func Path() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return filepath.Join(".config", "vert", "session.json")
	}
	return filepath.Join(home, ".config", "vert", "session.json")
}

// Save resolves each pane's cwd and writes the layout atomically.
func (s *Service) Save(layout Layout) error {
	if len(layout.Tabs) > maxTabs {
		return errors.New("too many tabs")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	remainingScrollback := maxScrollbackTotal
	for i := range layout.Tabs {
		tab := &layout.Tabs[i]
		if len(tab.PaneIDs) > maxPanesPerTab {
			return errors.New("too many panes in a tab")
		}
		if len(tab.Name) > maxNameLen {
			tab.Name = tab.Name[:maxNameLen]
		}
		tab.CWDs = make([]string, len(tab.PaneIDs))
		for j, id := range tab.PaneIDs {
			if s.CWD != nil {
				tab.CWDs[j] = s.CWD(id)
			}
		}
		tab.Scrollbacks = normalizeScrollbacks(tab.Scrollbacks, len(tab.PaneIDs), &remainingScrollback)
		tab.PaneIDs = nil
	}
	layout.Version = 1

	data, err := json.MarshalIndent(layout, "", "  ")
	if err != nil {
		return err
	}
	path := Path()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	// Write-then-rename: a crash mid-save never truncates the last good
	// session.
	tmp, err := os.CreateTemp(filepath.Dir(path), ".session-*")
	if err != nil {
		return err
	}
	defer func() { _ = os.Remove(tmp.Name()) }()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}

// Load returns the saved layout. No file (or an unreadable one) is an empty
// layout, not an error: the app just starts fresh.
func (s *Service) Load() (Layout, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := os.ReadFile(Path())
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return Layout{}, nil
		}
		return Layout{}, err
	}
	var layout Layout
	if err := json.Unmarshal(data, &layout); err != nil {
		return Layout{}, nil
	}
	if layout.Version != 1 {
		return Layout{}, nil
	}
	// Clamp on load too: a hand-edited or hostile session file should not
	// hand the frontend megabytes of scrollback.
	remainingScrollback := maxScrollbackTotal
	for i := range layout.Tabs {
		tab := &layout.Tabs[i]
		tab.Scrollbacks = normalizeScrollbacks(tab.Scrollbacks, len(tab.CWDs), &remainingScrollback)
	}
	return layout, nil
}

// Clear forgets the saved session.
func (s *Service) Clear() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	err := os.Remove(Path())
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

// normalizeScrollbacks aligns scrollbacks with the pane count, truncates each
// pane's tail to its cap and spends the remaining total budget. It returns nil
// when there is nothing to save so empty scrollback never bloats the file.
func normalizeScrollbacks(scrollbacks []string, panes int, remaining *int) []string {
	if len(scrollbacks) == 0 || panes == 0 {
		return nil
	}
	out := make([]string, panes)
	any := false
	for i := 0; i < panes && i < len(scrollbacks); i++ {
		s := clampScrollback(scrollbacks[i], maxScrollbackPerPane)
		if len(s) > *remaining {
			s = tailBytes(s, *remaining)
		}
		*remaining -= len(s)
		if s != "" {
			any = true
			out[i] = s
		}
	}
	if !any {
		return nil
	}
	return out
}

// clampScrollback keeps the last max bytes of s, starting on a UTF-8 rune
// boundary so truncation never produces mojibake.
func clampScrollback(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return tailBytes(s, max)
}

func tailBytes(s string, max int) string {
	if max <= 0 {
		return ""
	}
	if len(s) <= max {
		return s
	}
	start := len(s) - max
	for start < len(s) && !utf8.RuneStart(s[start]) {
		start++
	}
	return s[start:]
}
