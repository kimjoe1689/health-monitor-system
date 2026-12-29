package httpapi

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/kimjoe1689/health-monitor-system/server/schema"
)

// The console reads the judgement of the server. Research exports must not carry it.
func TestAssessmentIsOnTheConsoleListOnly(t *testing.T) {
	srv, _ := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	token := createDevice(t, srv, admin, "rules-1", "phone")
	event := sampleEvent("evt-rules")
	event.DeviceID = "rules-1"
	event.Values = map[string]any{"systolic": 185.0, "diastolic": 95.0}
	hash, _, err := schema.PayloadHash(event)
	if err != nil {
		t.Fatal(err)
	}
	if got := do(t, srv, http.MethodPost, "/api/v1/devices/rules-1/events", eventBody(event, hash), token); got.Code != http.StatusCreated {
		t.Fatalf("ingest %d %s", got.Code, got.Body.String())
	}
	list := do(t, srv, http.MethodGet, "/api/v1/dashboard/events", nil, admin)
	var body struct {
		Events []struct {
			OutOfDate  *bool `json:"out_of_date"`
			Assessment struct {
				Status         string `json:"status"`
				ReferenceRange string `json:"reference_range"`
				Severity       int    `json:"severity"`
			} `json:"assessment"`
		} `json:"events"`
	}
	if err := json.Unmarshal(list.Body.Bytes(), &body); err != nil || len(body.Events) != 1 {
		t.Fatalf("list %v %s", err, list.Body.String())
	}
	got := body.Events[0]
	if got.Assessment.Status != "prompt_assessment" || got.Assessment.Severity != 2 || got.Assessment.ReferenceRange == "" || got.OutOfDate == nil {
		t.Fatalf("assessment %+v", got)
	}
	for _, path := range []string{"events.json", "events.csv", "rq1.json", "rq2.json", "rq3.json", "rq4.json", "reconciliation.json"} {
		file := do(t, srv, http.MethodGet, "/api/v1/exports/"+path, nil, admin)
		if file.Code != http.StatusOK || strings.Contains(file.Body.String(), "assessment") || strings.Contains(file.Body.String(), "out_of_") {
			t.Fatalf("%s %d %s", path, file.Code, file.Body.String())
		}
	}
}
