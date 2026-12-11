package windows

import "testing"

func TestOpenURLHTTP(t *testing.T) {
	var got string
	s := NewService(func() {}, func(u string) error {
		got = u
		return nil
	})
	if err := s.OpenURL("http://example.com"); err != nil {
		t.Fatalf("OpenURL returned error: %v", err)
	}
	if got != "http://example.com" {
		t.Fatalf("openURL called with %q, want %q", got, "http://example.com")
	}
}

func TestOpenURLHTTPSWithPath(t *testing.T) {
	var got string
	s := NewService(func() {}, func(u string) error {
		got = u
		return nil
	})
	if err := s.OpenURL("https://example.com/path?a=1"); err != nil {
		t.Fatalf("OpenURL returned error: %v", err)
	}
	if got != "https://example.com/path?a=1" {
		t.Fatalf("openURL called with %q, want %q", got, "https://example.com/path?a=1")
	}
}

func TestOpenURLLeadingTrailingWhitespace(t *testing.T) {
	var got string
	s := NewService(func() {}, func(u string) error {
		got = u
		return nil
	})
	if err := s.OpenURL("  http://example.com  "); err != nil {
		t.Fatalf("OpenURL returned error: %v", err)
	}
	if got != "http://example.com" {
		t.Fatalf("openURL called with %q, want %q", got, "http://example.com")
	}
}

func TestOpenURLRejectsInvalid(t *testing.T) {
	cases := []string{
		"file:///etc/passwd",
		"javascript:alert(1)",
		"",
		"https://",
	}
	for _, c := range cases {
		invoked := false
		s := NewService(func() {}, func(u string) error {
			invoked = true
			return nil
		})
		if err := s.OpenURL(c); err == nil {
			t.Fatalf("OpenURL(%q) returned nil error, want error", c)
		}
		if invoked {
			t.Fatalf("OpenURL(%q) invoked openURL, want not invoked", c)
		}
	}
}

func TestOpenURLBrowserUnavailable(t *testing.T) {
	s := NewService(func() {}, nil)
	if err := s.OpenURL("http://example.com"); err == nil {
		t.Fatal("OpenURL with nil openURL returned nil error, want error")
	}
}

func TestNewWindowInvokesOpen(t *testing.T) {
	called := false
	s := NewService(func() { called = true }, nil)
	s.NewWindow()
	if !called {
		t.Fatal("NewWindow did not invoke open")
	}
}
