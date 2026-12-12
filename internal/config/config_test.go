package config

import "testing"

func TestDefaultSidebar(t *testing.T) {
	c := Default()
	if c.SidebarWidth != 220 {
		t.Errorf("SidebarWidth = %d, want 220", c.SidebarWidth)
	}
	if c.SidebarHidden {
		t.Errorf("SidebarHidden = true, want false")
	}
}

func TestClampSidebarWidth(t *testing.T) {
	cases := []struct {
		in   int
		want int
	}{
		{0, 220},
		{50, 140},
		{900, 480},
		{300, 300},
	}
	for _, c := range cases {
		got := clamp(Config{SidebarWidth: c.in}).SidebarWidth
		if got != c.want {
			t.Errorf("clamp(SidebarWidth=%d) = %d, want %d", c.in, got, c.want)
		}
	}
}

func TestSaveLoadSidebar(t *testing.T) {
	t.Setenv("HOME", t.TempDir())

	want := Default()
	want.SidebarWidth = 300
	want.SidebarHidden = true
	if err := Save(want); err != nil {
		t.Fatalf("Save: %v", err)
	}

	got, err := Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if got.SidebarWidth != want.SidebarWidth {
		t.Errorf("SidebarWidth = %d, want %d", got.SidebarWidth, want.SidebarWidth)
	}
	if got.SidebarHidden != want.SidebarHidden {
		t.Errorf("SidebarHidden = %v, want %v", got.SidebarHidden, want.SidebarHidden)
	}
}

func TestDefaultCursorStyle(t *testing.T) {
	c := Default()
	if c.CursorStyle != "block" {
		t.Errorf("CursorStyle = %q, want %q", c.CursorStyle, "block")
	}
}

func TestClampCursorStyle(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"", "block"},
		{"bogus", "block"},
		{"vertical", "block"},
		{"block", "block"},
		{"underline", "underline"},
		{"bar", "bar"},
		{"BAR", "block"},
	}
	for _, c := range cases {
		got := clamp(Config{CursorStyle: c.in}).CursorStyle
		if got != c.want {
			t.Errorf("clamp(CursorStyle=%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestSaveLoadCursorStyle(t *testing.T) {
	t.Setenv("HOME", t.TempDir())

	for _, style := range []string{"bar", "underline"} {
		want := Default()
		want.CursorStyle = style
		if err := Save(want); err != nil {
			t.Fatalf("Save(%q): %v", style, err)
		}
		got, err := Load()
		if err != nil {
			t.Fatalf("Load(%q): %v", style, err)
		}
		if got.CursorStyle != want.CursorStyle {
			t.Errorf("CursorStyle = %q, want %q", got.CursorStyle, want.CursorStyle)
		}
	}
}
