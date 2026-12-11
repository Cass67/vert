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
