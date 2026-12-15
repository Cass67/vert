// Package config loads and saves vert's settings. The file is plain TOML at
// ~/.config/vert/config.toml; the settings screen is the intended way to edit
// it, the file is just where it lives.
package config

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sync"

	"github.com/BurntSushi/toml"
)

// Config is the user-facing settings model. JSON tags feed the frontend,
// TOML tags the file on disk.
type Config struct {
	FontFamily     string  `toml:"font_family" json:"font_family"`
	FontSize       float64 `toml:"font_size" json:"font_size"`
	Scrollback     int     `toml:"scrollback" json:"scrollback"`
	Shell          string  `toml:"shell" json:"shell"`
	Theme          string  `toml:"theme" json:"theme"`
	TabSide        string  `toml:"tab_side" json:"tab_side"`
	CursorBlink    bool    `toml:"cursor_blink" json:"cursor_blink"`
	CursorStyle    string  `toml:"cursor_style" json:"cursor_style"`
	RestoreSession bool    `toml:"restore_session" json:"restore_session"`
	GpuRenderer    bool    `toml:"gpu_renderer" json:"gpu_renderer"`
	// SlowPasteDelayMS and SlowPasteChunk pace "Paste Slowly": a burst of
	// text into a slow serial link overruns the far end, so paste it in
	// chunks with a pause between them, the way iTerm2's slow paste does.
	SlowPasteDelayMS int `toml:"slow_paste_delay_ms" json:"slow_paste_delay_ms"`
	SlowPasteChunk   int `toml:"slow_paste_chunk" json:"slow_paste_chunk"`
	// SlowPasteDefault makes the ordinary paste chords paste slowly too, so
	// a slow serial link needs no second shortcut to remember.
	SlowPasteDefault bool `toml:"slow_paste_default" json:"slow_paste_default"`
	// SidebarWidth is the sidebar's width in CSS pixels; SidebarHidden
	// collapses it entirely. Clamped to [140, 480].
	SidebarWidth  int  `toml:"sidebar_width" json:"sidebar_width"`
	SidebarHidden bool `toml:"sidebar_hidden" json:"sidebar_hidden"`
}

// Default returns the settings vert ships with.
func Default() Config {
	return Config{
		FontFamily:     "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
		FontSize:       13,
		Scrollback:     5000,
		Theme:          "vert-dark",
		TabSide:        "left",
		CursorBlink:    true,
		CursorStyle:    "block",
		RestoreSession: true,
		// Off by default: GPU rendering depends on a healthy hardware GL
		// context (software GL is refused at runtime). The pinned
		// xterm-addon-webgl build is patched at build time for atlas, mipmap
		// and fractional-scaling defects; canvas remains the baseline.
		GpuRenderer: false,
		// iTerm2's slow paste defaults: 16 bytes every 20ms.
		SlowPasteDelayMS: 20,
		SlowPasteChunk:   16,
		SidebarWidth:     220,
	}
}

// Path is where settings live on every platform.
func Path() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return filepath.Join(".config", "vert", "config.toml")
	}
	return filepath.Join(home, ".config", "vert", "config.toml")
}

// Load reads the config file over the defaults. A missing file is not an
// error: it just means everything is still at its default.
func Load() (Config, error) {
	cfg := Default()
	data, err := os.ReadFile(Path())
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return cfg, nil
		}
		return cfg, err
	}
	if err := toml.Unmarshal(data, &cfg); err != nil {
		return Default(), err
	}
	return clamp(cfg), nil
}

// Save writes the config file, creating the directory if needed.
func Save(cfg Config) error {
	cfg = clamp(cfg)
	path := Path()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	data, err := toml.Marshal(cfg)
	if err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o644)
}

// clamp keeps out-of-range values from reaching the UI or the shells.
func clamp(cfg Config) Config {
	def := Default()
	if cfg.FontFamily == "" {
		cfg.FontFamily = def.FontFamily
	}
	if cfg.FontSize < 6 || cfg.FontSize > 48 {
		cfg.FontSize = def.FontSize
	}
	if cfg.Scrollback < 0 || cfg.Scrollback > 1_000_000 {
		cfg.Scrollback = def.Scrollback
	}
	if cfg.Theme == "" {
		cfg.Theme = def.Theme
	}
	if cfg.TabSide != "left" && cfg.TabSide != "right" {
		cfg.TabSide = def.TabSide
	}
	if cfg.CursorStyle != "block" && cfg.CursorStyle != "underline" && cfg.CursorStyle != "bar" {
		cfg.CursorStyle = def.CursorStyle
	}
	if cfg.SlowPasteDelayMS < 0 || cfg.SlowPasteDelayMS > 2000 {
		cfg.SlowPasteDelayMS = def.SlowPasteDelayMS
	}
	if cfg.SlowPasteChunk < 1 || cfg.SlowPasteChunk > 4096 {
		cfg.SlowPasteChunk = def.SlowPasteChunk
	}
	// 0 means an old config predates the field; anything else outside
	// [140, 480] is clamped to keep the sidebar usable on-screen.
	if cfg.SidebarWidth == 0 {
		cfg.SidebarWidth = def.SidebarWidth
	} else if cfg.SidebarWidth < 140 {
		cfg.SidebarWidth = 140
	} else if cfg.SidebarWidth > 480 {
		cfg.SidebarWidth = 480
	}
	return cfg
}

// Service is the Wails-bound settings API.
type Service struct {
	mu   sync.Mutex
	emit func(name string, data any)

	// Show opens or focuses the settings window. Wired by main once the
	// application exists.
	Show func()
}

// NewService builds a service that announces saved settings to every window.
func NewService(emit func(name string, data any)) *Service {
	return &Service{emit: emit}
}

// Get returns the current settings.
func (s *Service) Get() (Config, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return Load()
}

// Save validates and persists settings, returning what was applied. Every
// window hears about it so the terminal chrome updates live.
func (s *Service) Save(cfg Config) (Config, error) {
	s.mu.Lock()
	cfg = clamp(cfg)
	err := Save(cfg)
	s.mu.Unlock()
	if err != nil {
		return Config{}, err
	}
	if s.emit != nil {
		s.emit("vert:config", cfg)
	}
	return cfg, nil
}

// Open shows the settings window.
func (s *Service) Open() {
	if s.Show != nil {
		s.Show()
	}
}
