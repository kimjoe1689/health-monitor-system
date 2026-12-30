// Package google checks Google ID tokens (OpenID Connect) with Google's public keys.
//
// Google proves that a person controls a Google account. It proves neither
// who a patient is nor that a doctor has a licence.
package google

import (
	"context"
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/kimjoe1689/health-monitor-system/server/internal/account"
)

// CertsURL lists the keys Google signs with. Tests point it at a server of their own.
var CertsURL = "https://www.googleapis.com/oauth2/v3/certs"

// ErrToken is the one answer for every token that is not accepted.
var ErrToken = errors.New("google id token is not accepted")

// leeway allows for clocks that differ a little.
const leeway = time.Minute

var (
	subject = regexp.MustCompile(`^[\x21-\x7e]{1,255}$`)
	maxAge  = regexp.MustCompile(`max-age=(\d+)`)
	issuers = []string{"https://accounts.google.com", "accounts.google.com"}
)

// Identity is one Google account. Sub never changes; the address can.
type Identity struct{ Sub, Email string }

// Verifier keeps Google's keys between requests.
type Verifier struct {
	mu               sync.Mutex
	keys             map[string]*rsa.PublicKey
	fetched, expires time.Time
}

// Verify checks signature, issuer, audience, times and the verified address.
func (v *Verifier) Verify(ctx context.Context, token string, audiences []string) (Identity, error) {
	parts := strings.Split(strings.TrimSpace(token), ".")
	if len(parts) != 3 {
		return Identity{}, ErrToken
	}
	var header struct{ Alg, Kid string }
	if !part(parts[0], &header) || header.Alg != "RS256" || header.Kid == "" {
		return Identity{}, ErrToken
	}
	key, err := v.key(ctx, header.Kid)
	if err != nil {
		return Identity{}, err
	}
	signature, err := base64.RawURLEncoding.DecodeString(parts[2])
	sum := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if err != nil || key == nil || rsa.VerifyPKCS1v15(key, crypto.SHA256, sum[:], signature) != nil {
		return Identity{}, ErrToken
	}
	var claims struct {
		Iss, Aud, Sub, Email string
		Exp, Iat             float64
		Verified             any `json:"email_verified"`
	}
	now := float64(time.Now().Unix())
	if !part(parts[1], &claims) ||
		!slices.Contains(issuers, claims.Iss) ||
		claims.Aud == "" || !slices.Contains(audiences, claims.Aud) ||
		claims.Exp <= now-leeway.Seconds() ||
		claims.Iat <= 0 || claims.Iat > now+leeway.Seconds() ||
		(claims.Verified != true && claims.Verified != "true") ||
		!subject.MatchString(claims.Sub) {
		return Identity{}, ErrToken
	}
	email, err := account.NormalizeGoogleEmail(claims.Email)
	if err != nil {
		return Identity{}, ErrToken
	}
	return Identity{Sub: claims.Sub, Email: email}, nil
}

func part(text string, into any) bool {
	raw, err := base64.RawURLEncoding.DecodeString(text)
	return err == nil && json.Unmarshal(raw, into) == nil
}

// key returns nil for an unknown key id. An unknown id may mean Google changed
// keys, but made-up ids must not cause a request each.
func (v *Verifier) key(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	now := time.Now()
	fresh := now.Before(v.expires)
	if key := v.keys[kid]; fresh && (key != nil || now.Sub(v.fetched) < time.Minute) {
		return key, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, CertsURL, nil)
	if err != nil {
		return nil, err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("google keys: %w", err)
	}
	defer func() { _ = res.Body.Close() }()
	var body struct {
		Keys []struct{ Kid, Kty, N, E string }
	}
	if res.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&body) != nil {
		return nil, fmt.Errorf("google keys: status %d", res.StatusCode)
	}
	v.keys = map[string]*rsa.PublicKey{}
	for _, k := range body.Keys {
		n, errN := base64.RawURLEncoding.DecodeString(k.N)
		e, errE := base64.RawURLEncoding.DecodeString(k.E)
		if k.Kty == "RSA" && errN == nil && errE == nil && len(n) >= 256 && len(e) > 0 && len(e) <= 4 {
			v.keys[k.Kid] = &rsa.PublicKey{N: new(big.Int).SetBytes(n), E: int(new(big.Int).SetBytes(e).Int64())}
		}
	}
	age := 5 * time.Minute
	if m := maxAge.FindStringSubmatch(res.Header.Get("Cache-Control")); m != nil {
		if seconds, err := strconv.Atoi(m[1]); err == nil {
			age = time.Duration(seconds) * time.Second
		}
	}
	v.fetched, v.expires = now, now.Add(age)
	return v.keys[kid], nil
}
