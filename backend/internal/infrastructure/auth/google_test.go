package auth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// fakeGoogleServer は OpenID Connect の最小限の偽サーバー。
type fakeGoogleServer struct {
	*httptest.Server
	key       *rsa.PrivateKey
	signKey   *rsa.PrivateKey // ID トークンの署名に使う鍵（ふだんは key）
	claims    jwt.MapClaims
	tokenForm url.Values
	tokenCode int
}

func newFakeGoogleServer(t *testing.T) *fakeGoogleServer {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)
	f := &fakeGoogleServer{key: key, signKey: key, tokenCode: http.StatusOK}
	mux := http.NewServeMux()
	writeJSON := func(w http.ResponseWriter, code int, v any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(code)
		_ = json.NewEncoder(w).Encode(v)
	}
	mux.HandleFunc("/.well-known/openid-configuration", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]any{
			"issuer": f.URL, "authorization_endpoint": f.URL + "/auth", "token_endpoint": f.URL + "/token", "jwks_uri": f.URL + "/jwks",
			"id_token_signing_alg_values_supported": []string{"RS256"},
		})
	})
	mux.HandleFunc("/jwks", func(w http.ResponseWriter, _ *http.Request) {
		enc := base64.RawURLEncoding
		writeJSON(w, 200, map[string]any{"keys": []any{map[string]any{
			"kty": "RSA", "alg": "RS256", "use": "sig", "kid": "k1",
			"n": enc.EncodeToString(key.N.Bytes()), "e": enc.EncodeToString(big.NewInt(int64(key.E)).Bytes()),
		}}})
	})
	mux.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		f.tokenForm = r.PostForm
		if f.tokenCode != http.StatusOK {
			writeJSON(w, f.tokenCode, map[string]any{"error": "invalid_grant", "error_description": "secret-detail"})
			return
		}
		tok := jwt.NewWithClaims(jwt.SigningMethodRS256, f.claims)
		tok.Header["kid"] = "k1"
		signed, err := tok.SignedString(f.signKey)
		assert.NoError(t, err)
		writeJSON(w, 200, map[string]any{"access_token": "at", "token_type": "Bearer", "expires_in": 3600, "id_token": signed})
	})
	f.Server = httptest.NewServer(mux)
	t.Cleanup(f.Close)
	f.claims = jwt.MapClaims{
		"iss": f.URL, "aud": "test-client", "sub": "sub-1", "nonce": "nonce-1",
		"iat": time.Now().Unix(), "exp": time.Now().Add(time.Hour).Unix(),
		"email": "taro@example.com", "email_verified": true, "name": "太郎",
	}
	return f
}

func (f *fakeGoogleServer) google() *Google {
	return NewGoogle(GoogleConfig{Issuer: f.URL, ClientID: "test-client", ClientSecret: "test-secret", RedirectURL: "http://localhost:3000/api/v1/auth/google/callback"})
}

func TestGoogle_AuthURL(t *testing.T) {
	f := newFakeGoogleServer(t)

	raw, err := f.google().AuthURL(context.Background(), port.GoogleAuthRequest{State: "s", Nonce: "n", Verifier: "verifier"})

	require.NoError(t, err)
	u, err := url.Parse(raw)
	require.NoError(t, err)
	q := u.Query()
	sum := sha256.Sum256([]byte("verifier"))
	assert.Equal(t, "s", q.Get("state"))
	assert.Equal(t, "n", q.Get("nonce"))
	assert.Equal(t, "S256", q.Get("code_challenge_method"))
	assert.Equal(t, base64.RawURLEncoding.EncodeToString(sum[:]), q.Get("code_challenge"))
	assert.Equal(t, "openid email profile", q.Get("scope"))
	assert.Equal(t, "http://localhost:3000/api/v1/auth/google/callback", q.Get("redirect_uri"))
	assert.NotContains(t, raw, "test-secret")
	assert.NotContains(t, raw, "verifier=")
}

func TestGoogle_Exchange(t *testing.T) {
	f := newFakeGoogleServer(t)

	id, err := f.google().Exchange(context.Background(), "code-1", "verifier", "nonce-1")

	require.NoError(t, err)
	assert.Equal(t, port.GoogleIdentity{Sub: "sub-1", Email: "taro@example.com", EmailVerified: true, Name: "太郎"}, id)
	assert.Equal(t, "code-1", f.tokenForm.Get("code"))
	assert.Equal(t, "verifier", f.tokenForm.Get("code_verifier"))
}

func TestGoogle_ExchangeRejected(t *testing.T) {
	other, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)
	tests := map[string]func(f *fakeGoogleServer){
		"署名の鍵が違う":           func(f *fakeGoogleServer) { f.signKey = other },
		"宛先が違う":             func(f *fakeGoogleServer) { f.claims["aud"] = "other-client" },
		"発行元が違う":            func(f *fakeGoogleServer) { f.claims["iss"] = "https://evil.example.com" },
		"期限切れ":              func(f *fakeGoogleServer) { f.claims["exp"] = time.Now().Add(-time.Minute).Unix() },
		"nonce が違う":         func(f *fakeGoogleServer) { f.claims["nonce"] = "other" },
		"nonce が無い":         func(f *fakeGoogleServer) { delete(f.claims, "nonce") },
		"Google が code を断る": func(f *fakeGoogleServer) { f.tokenCode = http.StatusBadRequest },
	}
	for name, edit := range tests {
		t.Run(name, func(t *testing.T) {
			f := newFakeGoogleServer(t)
			edit(f)
			_, err := f.google().Exchange(context.Background(), "code-1", "verifier", "nonce-1")
			require.Error(t, err)
			// ログに出るので、code や Google の返事の本文を入れない
			assert.NotContains(t, err.Error(), "code-1")
			assert.NotContains(t, err.Error(), "secret-detail")
		})
	}
}

// Google が不調のときに失敗しても、直ったら使えるようになる
func TestGoogle_RetriesLoading(t *testing.T) {
	f := newFakeGoogleServer(t)
	g := f.google()
	issuer := g.cfg.Issuer
	g.cfg.Issuer = "http://127.0.0.1:1"
	_, err := g.AuthURL(context.Background(), port.GoogleAuthRequest{})
	require.Error(t, err)
	g.cfg.Issuer = issuer
	_, err = g.AuthURL(context.Background(), port.GoogleAuthRequest{})
	require.NoError(t, err)
}

func TestCookieSealer(t *testing.T) {
	key := []byte("test-cookie-signing-secret-01234567")
	s := NewCookieSealer(key, "oauth")
	v := s.Seal([]byte(`{"next":"/songs"}`))

	got, err := s.Open(v)
	require.NoError(t, err)
	assert.Equal(t, `{"next":"/songs"}`, string(got))

	forged := base64.RawURLEncoding.EncodeToString([]byte(`{"next":"/other"}`)) + v[len(v)-44:]
	for name, bad := range map[string]string{"中身の書き換え": forged, "空": "", "点が無い": "abc", "署名が無い": v[:len(v)-43]} {
		_, err := s.Open(bad)
		assert.Error(t, err, name)
	}
	_, err = NewCookieSealer(key, "reauth").Open(v)
	assert.Error(t, err, "別の種類の Cookie には使えない")
	_, err = NewCookieSealer([]byte("other-key-0123456789abcdef01234567"), "oauth").Open(v)
	assert.Error(t, err)
}
