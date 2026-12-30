package store

import (
	"testing"
	"time"
)

func TestClockAheadUsesReceipt(t *testing.T) {
	received := time.Date(2026, 12, 29, 16, 0, 30, 0, time.UTC)
	for _, c := range []struct {
		wall  string
		ahead bool
	}{
		{"2026-12-29T16:05:30Z", false}, // the tolerance itself
		{"2026-12-29T16:05:31Z", true},
		{"2036-01-01T00:00:00Z", true},
		{"2020-01-01T00:00:00Z", false},
	} {
		if got := clockAhead(&c.wall, received); got != c.ahead {
			t.Errorf("%s: ahead %v", c.wall, got)
		}
	}
	if clockAhead(nil, received) {
		t.Error("a reading without a clock cannot be ahead")
	}
	future := time.Now().Add(365 * 24 * time.Hour).UTC().Format(time.RFC3339)
	if !outOfDate(&future, time.Now().Add(-48*time.Hour)) {
		t.Error("a reading received two days ago is old, whatever its device says")
	}
	if outOfDate(&future, time.Now()) {
		t.Error("a reading received now is not old")
	}
	old := time.Now().Add(-48 * time.Hour).UTC().Format(time.RFC3339)
	if !outOfDate(&old, time.Now()) {
		t.Error("a late upload keeps its time of measurement")
	}
}
