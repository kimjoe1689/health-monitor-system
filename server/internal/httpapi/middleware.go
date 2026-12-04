package httpapi

import (
	"errors"
	"log/slog"
	"net/http"
	"runtime/debug"
	"time"

	"github.com/go-chi/chi/v5/middleware"
)

// MaxBodyBytes caps every request body.
const MaxBodyBytes = 1 << 20

// recoverer logs the panic and stack server-side and answers with the same
// JSON body the Worker's onError uses. The stack never reaches the client.
func recoverer(logger *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				rec := recover()
				if rec == nil {
					return
				}
				if err, ok := rec.(error); ok && errors.Is(err, http.ErrAbortHandler) {
					panic(rec)
				}
				logger.Error("panic", "method", r.Method, "path", r.URL.Path,
					"request_id", middleware.GetReqID(r.Context()), "panic", rec, "stack", string(debug.Stack()))
				if r.Header.Get("Connection") != "Upgrade" {
					writeError(w, http.StatusInternalServerError, "internal error")
				}
			}()
			next.ServeHTTP(w, r)
		})
	}
}

// limitInFlight bounds concurrent requests. A request waits up to queueWait
// for a slot and then gets 503 with Retry-After instead of piling onto the
// single SQLite writer.
func limitInFlight(max int, queueWait time.Duration) func(http.Handler) http.Handler {
	slots := make(chan struct{}, max)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			select {
			case slots <- struct{}{}:
			default:
				timer := time.NewTimer(queueWait)
				select {
				case slots <- struct{}{}:
					timer.Stop()
				case <-timer.C:
					w.Header().Set("Retry-After", "1")
					writeError(w, http.StatusServiceUnavailable, "server busy")
					return
				case <-r.Context().Done():
					timer.Stop()
					return
				}
			}
			defer func() { <-slots }()
			next.ServeHTTP(w, r)
		})
	}
}

func limitBody(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		max := int64(MaxBodyBytes)
		if r.URL.Path == "/api/v1/doctor/credentials" {
			max = credentialBodyBytes
		}
		if r.ContentLength > max {
			writeError(w, http.StatusRequestEntityTooLarge, "request body too large")
			return
		}
		if r.Body != nil {
			r.Body = http.MaxBytesReader(w, r.Body, max)
		}
		next.ServeHTTP(w, r)
	})
}
