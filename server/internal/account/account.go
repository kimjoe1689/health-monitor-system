// Package account validates Google-mail registration without touching the
// existing admin user table.
package account

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"golang.org/x/crypto/bcrypt"
	"golang.org/x/crypto/pbkdf2"
)

const (
	ProviderEmail = "google_email"
	ProviderOAuth = "google_oauth"

	pbkdf2Iterations = 10_000
	pbkdf2KeyLen     = 32
	pbkdf2MaxIter    = 100_000
)

// googleLocal is the local part of a Gmail address: no leading, trailing, or
// doubled dots, 1–64 characters.
var googleEmail = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@(gmail\.com|googlemail\.com)$`)

var (
	ErrEmailRequired   = errors.New("email is required")
	ErrEmailInvalid    = errors.New("email must be a Gmail address")
	ErrRole            = errors.New("role is not allowed")
	ErrPassword        = errors.New("password must be at least 8 characters")
	ErrManagedPassword = errors.New("password must be at least 6 characters")
	ErrUsername        = errors.New("username must be 1-80 letters, digits, dots, underscores, or hyphens")
	ErrIDToken         = errors.New("google id token is not accepted offline")
)

// NormalizeGoogleEmail trims and lowercases a Gmail or Googlemail address.
func NormalizeGoogleEmail(raw string) (string, error) {
	email := strings.ToLower(strings.TrimSpace(raw))
	if email == "" {
		return "", ErrEmailRequired
	}
	if strings.Contains(email, "..") || !googleEmail.MatchString(email) {
		return "", ErrEmailInvalid
	}
	return email, nil
}

// AppRole accepts only the self-service roles. admin is rejected so a
// registrant cannot promote themselves.
func AppRole(role string) (string, error) {
	switch strings.TrimSpace(role) {
	case "patient", "doctor", "caregiver":
		return strings.TrimSpace(role), nil
	default:
		return "", ErrRole
	}
}

// Provider reports how the account authenticated. An empty token is a
// password registration. A token of the form "test." + email is the offline
// fixture used by unit tests and LAN setups; it never calls Google.
func Provider(email, idToken string) (string, error) {
	token := strings.TrimSpace(idToken)
	if token == "" {
		return ProviderEmail, nil
	}
	if token == "test."+email {
		return ProviderOAuth, nil
	}
	return "", ErrIDToken
}

// HashPassword stores PBKDF2-SHA256 in the same form as the Worker:
// pbkdf2-sha256$iterations$saltHex$hashHex.
func HashPassword(password string) (string, error) {
	return hashPassword(password, 8)
}

// HashShortPassword is for seeded demo accounts and accounts an administrator manages.
func HashShortPassword(password string) (string, error) {
	return hashPassword(password, 6)
}

func hashPassword(password string, min int) (string, error) {
	if len(password) < min {
		return "", ErrPassword
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	derived := pbkdf2.Key([]byte(password), salt, pbkdf2Iterations, pbkdf2KeyLen, sha256.New)
	return fmt.Sprintf("pbkdf2-sha256$%d$%s$%s", pbkdf2Iterations, hex.EncodeToString(salt), hex.EncodeToString(derived)), nil
}

// publishedPasswordSHA256 is the password this public repository used to ship.
const publishedPasswordSHA256 = "18138372fad4b94533cd4881f03dc6c69296dd897234e0cee83f727e2e6b1f63"

// IsPublishedPassword reports whether password is the one everybody can read
// in the repository history. It is refused outside a demo environment.
func IsPublishedPassword(password string) bool {
	sum := sha256.Sum256([]byte(password))
	return hex.EncodeToString(sum[:]) == publishedPasswordSHA256
}

// DemoPassword returns the password for the demo accounts, or "" unless
// BYLW_SEED_DEMO_ACCOUNTS is true and BYLW_DEMO_ACCOUNT_PASSWORD has at least
// 6 characters.
func DemoPassword(getenv func(string) string) string {
	password := getenv("BYLW_DEMO_ACCOUNT_PASSWORD")
	if getenv("BYLW_SEED_DEMO_ACCOUNTS") != "true" || len(password) < 6 {
		return ""
	}
	return password
}

// VerifyPassword checks a stored PBKDF2 hash. A wrong password is false, nil.
func VerifyPassword(password, stored string) (bool, error) {
	if strings.HasPrefix(stored, "$2") {
		return bcrypt.CompareHashAndPassword([]byte(stored), []byte(password)) == nil, nil
	}
	parts := strings.Split(stored, "$")
	if len(parts) != 4 || parts[0] != "pbkdf2-sha256" {
		return false, nil
	}
	var iterations int
	if _, err := fmt.Sscan(parts[1], &iterations); err != nil || iterations < 1 || iterations > pbkdf2MaxIter {
		return false, nil
	}
	salt, err := hex.DecodeString(parts[2])
	if err != nil || len(parts[3]) != pbkdf2KeyLen*2 {
		return false, nil
	}
	derived := pbkdf2.Key([]byte(password), salt, iterations, pbkdf2KeyLen, sha256.New)
	return hex.EncodeToString(derived) == strings.ToLower(parts[3]), nil
}

// DisplayName trims a name and falls back to the mailbox local part.
func DisplayName(name, email string) string {
	name = strings.TrimSpace(name)
	if name == "" {
		name, _, _ = strings.Cut(email, "@")
	}
	if len(name) > 80 {
		name = name[:80]
	}
	return name
}
