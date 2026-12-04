package clinical

import (
	"encoding/base64"
	"strings"
	"testing"
)

func TestDecodeLicense(t *testing.T) {
	ok := base64.StdEncoding.EncodeToString([]byte("png-bytes"))
	if _, err := DecodeLicense("image/png", ok); err != nil {
		t.Fatal(err)
	}
	if _, err := DecodeLicense("text/plain", ok); err == nil {
		t.Fatal("plain text accepted")
	}
	huge := base64.StdEncoding.EncodeToString([]byte(strings.Repeat("a", MaxLicenseBytes+1)))
	if _, err := DecodeLicense("image/jpeg", huge); err != ErrTooLarge {
		t.Fatalf("oversize %v", err)
	}
}

func TestProfileAndPrescription(t *testing.T) {
	if err := Profile("cardiology", "City Hospital", "bio", 12); err != nil {
		t.Fatal(err)
	}
	if err := Profile("", "City", "bio", 1); err == nil {
		t.Fatal("empty specialty")
	}
	if err := Prescription("Aspirin", "100 mg", "twice daily", "after food", 7); err != nil {
		t.Fatal(err)
	}
	if err := Prescription("", "100 mg", "daily", "", 7); err == nil {
		t.Fatal("empty medication")
	}
}
