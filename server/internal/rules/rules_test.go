package rules

import (
	"encoding/json"
	"os"
	"testing"
	"time"
)

// The Worker, the console, the H5 page and healthApp run the same file.
func TestSharedVectors(t *testing.T) {
	raw, err := os.ReadFile("testdata/vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vectors []struct {
		Name, Type, Unit, Sensor, Reason string
		Values                           map[string]any
		Age                              int
		Status                           *string
	}
	if err := json.Unmarshal(raw, &vectors); err != nil {
		t.Fatal(err)
	}
	if len(vectors) < 80 {
		t.Fatalf("only %d vectors", len(vectors))
	}
	for _, v := range vectors {
		got := Evaluate(v.Type, v.Unit, v.Sensor, v.Values, v.Age)
		if v.Status == nil {
			if got != nil {
				t.Errorf("%s: got %+v, want no assessment", v.Name, got)
			}
			continue
		}
		if got == nil || got.Status != *v.Status || got.Reason != v.Reason {
			t.Errorf("%s: got %+v, want %s %q", v.Name, got, *v.Status, v.Reason)
			continue
		}
		if want := *v.Status == "needs_attention" || *v.Status == "prompt_assessment"; got.OutOfRange() != want {
			t.Errorf("%s: out of range %v, want %v", v.Name, got.OutOfRange(), want)
		}
		if got.RuleVersion == "" || got.Source == "" || got.LabelKey == "" || got.ReviewStatus != "pending_medical_validation" {
			t.Errorf("%s: incomplete %+v", v.Name, got)
		}
		if (got.ReferenceRange == "") != (*v.Status == "not_rated") {
			t.Errorf("%s: reference range %q", v.Name, got.ReferenceRange)
		}
	}
}

func TestOutOfDate(t *testing.T) {
	now := time.Date(2026, 1, 2, 12, 0, 0, 0, time.UTC)
	if OutOfDate(now.Add(-24*time.Hour), now) || !OutOfDate(now.Add(-24*time.Hour-time.Second), now) {
		t.Fatal("the limit is 24 hours")
	}
}
