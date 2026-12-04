// Package clinical checks doctor credentials and prescriptions.
package clinical

import (
	"encoding/base64"
	"errors"
	"strings"
)

const MaxLicenseBytes = 2 << 20

var allowedMIME = map[string]bool{
	"image/jpeg":      true,
	"image/png":       true,
	"image/webp":      true,
	"application/pdf": true,
}

var (
	ErrMIME     = errors.New("license file type is not allowed")
	ErrTooLarge = errors.New("license file is larger than 2MB")
	ErrLicense  = errors.New("license number and file are required")
	ErrProfile  = errors.New("profile fields are invalid")
	ErrRx       = errors.New("prescription fields are invalid")
)

// DecodeLicense checks the MIME allow-list and the decoded size.
func DecodeLicense(mime, data string) ([]byte, error) {
	mime = strings.ToLower(strings.TrimSpace(mime))
	if !allowedMIME[mime] {
		return nil, ErrMIME
	}
	raw := strings.TrimSpace(data)
	if raw == "" || len(raw) > (MaxLicenseBytes/3)*4+4 {
		return nil, ErrTooLarge
	}
	decoded, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		decoded, err = base64.RawStdEncoding.DecodeString(raw)
	}
	if err != nil {
		return nil, ErrMIME
	}
	if len(decoded) == 0 || len(decoded) > MaxLicenseBytes {
		return nil, ErrTooLarge
	}
	return decoded, nil
}

// Profile checks the public biography fields.
func Profile(specialty, hospital, bio string, years int) error {
	if strings.TrimSpace(specialty) == "" || len(specialty) > 120 || len(hospital) > 120 || len(bio) > 2000 || years < 0 || years > 80 {
		return ErrProfile
	}
	return nil
}

// Prescription checks the required medication fields.
func Prescription(name, dosage, frequency, instructions string, days int) error {
	if strings.TrimSpace(name) == "" || len(name) > 160 ||
		strings.TrimSpace(dosage) == "" || len(dosage) > 80 ||
		strings.TrimSpace(frequency) == "" || len(frequency) > 80 ||
		len(instructions) > 2000 || days < 1 || days > 365 {
		return ErrRx
	}
	return nil
}
