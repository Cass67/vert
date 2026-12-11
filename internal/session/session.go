// Package session persists the window's layout — tab order, names, colors,
// split trees, and each pane's working directory — so a launch can pick up
// where the last one left off. The frontend owns the shape; this package
// resolves live cwds from the shell processes and writes the file atomically.
package session

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
)

// Tab is one saved tab. Tree is a split tree whose leaves are pane indices
// into CWDs (file form) or PaneIDs (save form, resolved by Save).
type Tab struct {
	Name       string          `json:"name"`
	Renamed    bool            `json:"renamed"`
	Color      string          `json:"color"`
	Tree       json.RawMessage `json:"tree"`
	PaneIDs    []string        `json:"pane_ids,omitempty"`
	CWDs       []string        `json:"cwds,omitempty"`
	ActivePane int             `json:"active_pane"`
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
