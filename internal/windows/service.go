// Package windows exposes opening another terminal window in this process.
// Windows share the PTY service and settings but keep separate tab layouts;
// only the first window restores and saves the session.
package windows

// Service is the Wails-bound window API.
type Service struct {
	open func()
}

// NewService builds a service that calls open for each new window.
func NewService(open func()) *Service {
	return &Service{open: open}
}

// NewWindow opens another terminal window.
func (s *Service) NewWindow() {
	if s.open != nil {
		s.open()
	}
}
