package session

import (
	"encoding/json"
	"reflect"
	"testing"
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