package session

import (
	"encoding/json"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"unicode/utf8"
)

// One runnable check of the save/resolve/load/clear round trip.
func TestRoundTrip(t *testing.T) {
	t.Setenv("HOME", t.TempDir())

	s := NewService()
	s.CWD = func(id string) string { return "/tmp/" + id }

	tree := json.RawMessage(`{"dir":"row","first":0,"second":1,"ratio":0.5}`)
	in := Layout{
		ActiveTab: 0,
		Tabs: []Tab{
			{
				Name:       "build",
				Renamed:    true,
				Color:      "#7aa2f7",
				Tree:       tree,
				PaneIDs:    []string{"a", "b"},
				ActivePane: 1,
			},
		},
	}
	if err := s.Save(in); err != nil {
		t.Fatalf("save: %v", err)
	}

	out, err := s.Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if out.Version != 1 || len(out.Tabs) != 1 {
		t.Fatalf("bad layout: %+v", out)
	}
	tab := out.Tabs[0]
	if tab.Name != "build" || !tab.Renamed || tab.Color != "#7aa2f7" || tab.ActivePane != 1 {
		t.Fatalf("tab metadata lost: %+v", tab)
	}
	if len(tab.CWDs) != 2 || tab.CWDs[0] != "/tmp/a" || tab.CWDs[1] != "/tmp/b" {
		t.Fatalf("cwds not resolved: %+v", tab.CWDs)
	}
	// RawMessage round-trips reformat whitespace; compare the parsed value.
	var want, got any
	if err := json.Unmarshal(tree, &want); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(tab.Tree, &got); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(want, got) {
		t.Fatalf("tree changed: %s", tab.Tree)
	}
	if len(tab.PaneIDs) != 0 {
		t.Fatal("pane ids should not persist")
	}

	if err := s.Clear(); err != nil {
		t.Fatalf("clear: %v", err)
	}
	empty, err := s.Load()
	if err != nil || len(empty.Tabs) != 0 {
		t.Fatalf("session not cleared: %+v err=%v", empty, err)
	}
}
func TestScrollbacksRoundTripAndClamp(t *testing.T) {
	t.Setenv("HOME", t.TempDir())

	s := NewService()
	s.CWD = func(id string) string { return "/tmp/" + id }

	tree := json.RawMessage(`0`)
	big := strings.Repeat("x", maxScrollbackPerPane+64) + "TAIL"
	scrolls := []string{"line one\nline two", big}
	paneIDs := make([]string, 20)
	scrollbacks := make([]string, 20)
	for i := range paneIDs {
		paneIDs[i] = "p" + strconv.Itoa(i)
		scrollbacks[i] = big
	}
	scrollbacks[0] = scrolls[0]
	in := Layout{Tabs: []Tab{{
		Name:        "work",
		Tree:        tree,
		PaneIDs:     paneIDs,
		Scrollbacks: scrollbacks,
	}}}
	if err := s.Save(in); err != nil {
		t.Fatalf("save: %v", err)
	}
	out, err := s.Load()
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	got := out.Tabs[0].Scrollbacks
	if len(got) != len(paneIDs) {
		t.Fatalf("scrollbacks len = %d, want %d", len(got), len(paneIDs))
	}
	if got[0] != scrolls[0] {
		t.Fatalf("short scrollback changed: %q", got[0])
	}
	total := 0
	for i, s := range got {
		if len(s) > maxScrollbackPerPane {
			t.Errorf("pane %d scrollback len = %d, want <= %d", i, len(s), maxScrollbackPerPane)
		}
		if !utf8.ValidString(s) {
			t.Errorf("pane %d scrollback is not valid UTF-8", i)
		}
		total += len(s)
	}
	if total > maxScrollbackTotal {
		t.Errorf("total scrollback = %d, want <= %d", total, maxScrollbackTotal)
	}
	if !strings.HasSuffix(got[1], "TAIL") {
		t.Errorf("clamped scrollback lost its tail: %q", got[1][:min(len(got[1]), 40)])
	}
}

func TestClampScrollbackKeepsRuneBoundary(t *testing.T) {
	// "é" is 2 bytes; cutting at 7 bytes lands inside a rune at index 1.
	got := clampScrollback("éééé", 7)
	if got != "ééé" {
		t.Fatalf("clampScrollback = %q, want %q", got, "ééé")
	}
	if !utf8.ValidString(got) {
		t.Fatal("clamped scrollback is not valid UTF-8")
	}
}
