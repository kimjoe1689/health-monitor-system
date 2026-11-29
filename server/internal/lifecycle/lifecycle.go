// Package lifecycle serves HTTP until the context ends, then drains.
package lifecycle

import (
	"context"
	"errors"
	"net"
	"net/http"
	"sync/atomic"
	"time"
)

// Drain tracks whether shutdown has started. /ready reads it so a load
// balancer stops routing here before connections close.
type Drain struct{ on atomic.Bool }

func (d *Drain) Draining() bool { return d.on.Load() }

// Serve runs srv on ln until ctx is done. It then marks drain, stops
// accepting connections, and waits up to grace for in-flight requests.
// It returns nil after a clean drain.
func Serve(ctx context.Context, srv *http.Server, ln net.Listener, drain *Drain, grace time.Duration) error {
	errc := make(chan error, 1)
	go func() { errc <- srv.Serve(ln) }()
	select {
	case err := <-errc:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
	}
	if drain != nil {
		drain.on.Store(true)
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), grace)
	defer cancel()
	shutdownErr := srv.Shutdown(shutdownCtx)
	if err := <-errc; err != nil && !errors.Is(err, http.ErrServerClosed) {
		return errors.Join(shutdownErr, err)
	}
	if shutdownErr != nil {
		_ = srv.Close()
		return shutdownErr
	}
	return nil
}
