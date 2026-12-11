// Package windows exposes opening another terminal window in this process.
// Windows share the PTY service and settings but keep separate tab layouts;
// only the first window restores and saves the session.
package windows

import (
	"errors"
	"net/url"
	"strings"
)

// Service is the Wails-bound window API.
type Service struct {
	open    func()
	openURL func(string) error
}

// NewService builds a service that calls open for each new window and openURL for browser URLs.
func NewService(open func(), openURL func(string) error) *Service {
	return &Service{open: open, openURL: openURL}
}

// NewWindow opens another terminal window.
func (s *Service) NewWindow() {
	if s.open != nil {
		s.open()
	}
}

// OpenURL opens rawURL in the default browser.
func (s *Service) OpenURL(rawURL string) error {
	rawURL = strings.TrimSpace(rawURL)
	u, err := url.Parse(rawURL)
	if err != nil {
		return errors.New("invalid URL: " + err.Error())
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return errors.New("unsupported URL scheme: " + u.Scheme)
	}
	if u.Host == "" {
		return errors.New("URL missing host")
	}
	if s.openURL == nil {
		return errors.New("browser unavailable")
	}
	return s.openURL(u.String())
}
