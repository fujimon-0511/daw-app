package config

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const testCookieSecret = "test-cookie-signing-secret-01234567"

func googleEnv() map[string]string {
	env := requiredEnv()
	env["COOKIE_SIGNING_SECRET"] = testCookieSecret
	env["GOOGLE_CLIENT_ID"] = "test-client"
	env["GOOGLE_CLIENT_SECRET"] = "test-client-secret"
	return env
}

func productionEnv() map[string]string {
	env := googleEnv()
	for k, v := range map[string]string{
		"APP_ENV": "production", "APP_ORIGIN": "https://example.vercel.app", "TERMS_VERSION": "1.0",
		"SMTP_HOST": "smtp.example.com", "SMTP_USERNAME": "app@example.com", "SMTP_PASSWORD": "test-app-password", "MAIL_FROM": "app@example.com",
	} {
		env[k] = v
	}
	return env
}

func TestLoad_Google(t *testing.T) {
	cfg, err := Load(fakeEnv(googleEnv()))
	require.NoError(t, err)
	assert.True(t, cfg.Google.Enabled())
	assert.Equal(t, []byte(testCookieSecret), cfg.CookieSigningSecret)

	_, err = Load(fakeEnv(productionEnv()))
	require.NoError(t, err)
}

// 手元では、入れなければ Google ログインが使えないだけで起動できる
func TestLoad_GoogleOptionalInLocal(t *testing.T) {
	cfg, err := Load(fakeEnv(requiredEnv()))
	require.NoError(t, err)
	assert.False(t, cfg.Google.Enabled())
}

func TestLoad_GoogleInvalid(t *testing.T) {
	tests := []struct {
		name string
		base func() map[string]string
		key  string
		val  string
	}{
		{"本番で ID が無い", productionEnv, "GOOGLE_CLIENT_ID", ""},
		{"本番で秘密の値が無い", productionEnv, "GOOGLE_CLIENT_SECRET", ""},
		{"本番で Cookie の鍵が無い", productionEnv, "COOKIE_SIGNING_SECRET", ""},
		{"本番で偽の Google は使えない", productionEnv, "GOOGLE_ISSUER", "http://localhost:9900"},
		{"手元で片方だけ", googleEnv, "GOOGLE_CLIENT_SECRET", ""},
		{"手元で Cookie の鍵が無い", googleEnv, "COOKIE_SIGNING_SECRET", ""},
		{"Cookie の鍵が短い", googleEnv, "COOKIE_SIGNING_SECRET", "short"},
		{"Cookie の鍵が JWT の鍵と同じ", googleEnv, "COOKIE_SIGNING_SECRET", testJWTKey},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			env := tt.base()
			env[tt.key] = tt.val
			_, err := Load(fakeEnv(env))
			require.Error(t, err)
			assert.Contains(t, err.Error(), tt.key)
			if tt.val != "" {
				assert.NotContains(t, err.Error(), tt.val, "値そのものは出さない")
			}
		})
	}
}
