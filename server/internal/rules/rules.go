// Package rules judges one stored reading against the general adult reference
// ranges in health-rules.json. The Worker reads the same file and follows the
// same steps (worker/src/rules.ts); testdata/vectors.json holds both to the
// same results. Sources and limits: docs/health-rules.md.
package rules

import (
	_ "embed"
	"encoding/json"
	"time"
)

//go:embed health-rules.json
var file []byte

type band struct {
	Op     string  `json:"op"`
	Limit  float64 `json:"limit"`
	Status string  `json:"status"`
}

type indicator struct {
	Unit           string   `json:"unit"`
	ReferenceRange string   `json:"reference_range"`
	Source         string   `json:"source"`
	HigherFirst    []string `json:"higher_first"`
	// NotRatedSensors measure at a place the range was not made for. The value is the advice to show.
	NotRatedSensors map[string]string `json:"not_rated_sensors"`
	Values         map[string]struct {
		Possible [2]float64 `json:"possible"`
		Bands    []band     `json:"bands"`
	} `json:"values"`
}

type look struct {
	Severity          *int   `json:"severity"`
	Color             string `json:"color"`
	Icon              string `json:"icon"`
	LabelKey          string `json:"label_key"`
	RecommendationKey string `json:"recommendation_key"`
}

var set struct {
	RuleVersion     string               `json:"rule_version"`
	ReviewStatus    string               `json:"review_status"`
	AdultMinAge     int                  `json:"adult_min_age"`
	StaleAfterHours int                  `json:"stale_after_hours"`
	Statuses        map[string]look      `json:"statuses"`
	Indicators      map[string]indicator `json:"indicators"`
}

func init() {
	if err := json.Unmarshal(file, &set); err != nil {
		panic("health-rules.json: " + err.Error())
	}
}

// Assessment is what a client shows next to a reading. It is display
// information about one reading, not a diagnosis.
type Assessment struct {
	Indicator string `json:"indicator"`
	Unit      string `json:"unit"`
	// ReferenceRange is empty when the adult range was not applied.
	ReferenceRange string `json:"reference_range"`
	Status         string `json:"status"`
	// Reason is age, site, unit, type, impossible or incomplete, or empty.
	Reason            string `json:"reason"`
	Severity          *int   `json:"severity"`
	LabelKey          string `json:"label_key"`
	Color             string `json:"color"`
	Icon              string `json:"icon"`
	RecommendationKey string `json:"recommendation_key"`
	RuleVersion       string `json:"rule_version"`
	ReviewStatus      string `json:"review_status"`
	Source            string `json:"source"`
}

// OutOfRange is the older yes/no field, kept for released healthApp versions.
func (a *Assessment) OutOfRange() bool {
	return a != nil && a.Severity != nil && *a.Severity > 0
}

// Evaluate returns nil for a type without a reference range. ageYears is 0
// when unknown, sensor is the kind of device.
func Evaluate(kind, unit, sensor string, values map[string]any, ageYears int) *Assessment {
	rule, ok := set.Indicators[kind]
	if !ok {
		return nil
	}
	status, reason := judge(rule, unit, sensor, values, ageYears)
	shown := set.Statuses[status]
	reference := rule.ReferenceRange
	if status == "not_rated" {
		reference = ""
	}
	advice := shown.RecommendationKey
	if reason == "site" {
		advice = rule.NotRatedSensors[sensor]
	}
	return &Assessment{
		Indicator: kind, Unit: rule.Unit, ReferenceRange: reference, Status: status, Reason: reason,
		Severity: shown.Severity, LabelKey: shown.LabelKey, Color: shown.Color, Icon: shown.Icon,
		RecommendationKey: advice, RuleVersion: set.RuleVersion, ReviewStatus: set.ReviewStatus, Source: rule.Source,
	}
}

func judge(rule indicator, unit, sensor string, values map[string]any, ageYears int) (status, reason string) {
	missing := 0
	for key := range rule.Values {
		if values[key] == nil {
			missing++
		}
	}
	if missing == len(rule.Values) {
		return "no_data", ""
	}
	if unit != rule.Unit {
		return "not_rated", "unit"
	}
	if missing > 0 {
		return "invalid_data", "incomplete"
	}
	numbers := make(map[string]float64, len(rule.Values))
	for key := range rule.Values {
		n, ok := values[key].(float64)
		if !ok {
			return "invalid_data", "type"
		}
		numbers[key] = n
	}
	for key, value := range rule.Values {
		if numbers[key] < value.Possible[0] || numbers[key] > value.Possible[1] {
			return "invalid_data", "impossible"
		}
	}
	if len(rule.HigherFirst) == 2 && numbers[rule.HigherFirst[0]] <= numbers[rule.HigherFirst[1]] {
		return "invalid_data", "impossible"
	}
	if ageYears > 0 && ageYears < set.AdultMinAge {
		return "not_rated", "age"
	}
	if _, skip := rule.NotRatedSensors[sensor]; skip {
		return "not_rated", "site"
	}
	status = "within_range"
	for key, value := range rule.Values {
		for _, b := range value.Bands {
			if !b.holds(numbers[key]) {
				continue
			}
			if *set.Statuses[b.Status].Severity > *set.Statuses[status].Severity {
				status = b.Status
			}
		}
	}
	return status, ""
}

func (b band) holds(n float64) bool {
	switch b.Op {
	case "lt":
		return n < b.Limit
	case "le":
		return n <= b.Limit
	case "ge":
		return n >= b.Limit
	default:
		return n > b.Limit
	}
}

// OutOfDate says whether a reading is too old to describe the person now.
// It is separate from the status: an old reading keeps its status.
func OutOfDate(at, now time.Time) bool {
	return now.Sub(at) > time.Duration(set.StaleAfterHours)*time.Hour
}
