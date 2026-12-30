package config

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// メール送信の設定（#61、14 の 9.1・11章、16 の 4.1）

// 手元では、何も入れなければ Mailpit（localhost:1025）へ、暗号化なしで送る
func TestLoad_SMTPLocalDefaults(t *testing.T) {
	cfg, err := Load(fakeEnv(requiredEnv()))

	require.NoError(t, err)
	assert.Equal(t, "localhost", cfg.SMTP.Host)
	assert.Equal(t, 1025, cfg.SMTP.Port)
	assert.Empty(t, cfg.SMTP.Username)
	assert.Empty(t, cfg.SMTP.Password)
	assert.NotEmpty(t, cfg.SMTP.From)
	assert.False(t, cfg.SMTP.RequireTLS)
	assert.Equal(t, 3, cfg.RateLimits.MailPerHour)
}

func TestLoad_SMTPValues(t *testing.T) {
	env := requiredEnv()
	env["SMTP_HOST"] = "mailpit"
	env["SMTP_PORT"] = "2525"
	env["MAIL_FROM"] = "アプリ <app@example.com>"

	cfg, err := Load(fakeEnv(env))

	require.NoError(t, err)
	assert.Equal(t, "mailpit", cfg.SMTP.Host)
	assert.Equal(t, 2525, cfg.SMTP.Port)
	assert.Equal(t, "アプリ <app@example.com>", cfg.SMTP.From)
}

func TestLoad_SMTPBadPort(t *testing.T) {
	env := requiredEnv()
	env["SMTP_PORT"] = "abc"

	_, err := Load(fakeEnv(env))

	require.Error(t, err)
	assert.Contains(t, err.Error(), "SMTP_PORT")
}

func TestLoad_SMTPBadFrom(t *testing.T) {
	env := requiredEnv()
	env["MAIL_FROM"] = "アドレスではない"

	_, err := Load(fakeEnv(env))

	require.Error(t, err)
	assert.Contains(t, err.Error(), "MAIL_FROM")
}

func productionEnv() map[string]string {
	env := googleEnv() // 本番は Google ログインの設定も要る（#60）
	env["APP_ENV"] = "production"
	env["APP_ORIGIN"] = "https://app.example.com"
	env["TERMS_VERSION"] = "1.0"
	env["SMTP_HOST"] = "smtp.example.com"
	env["SMTP_USERNAME"] = "app@example.com"
	env["SMTP_PASSWORD"] = "test-app-password"
	env["MAIL_FROM"] = "アプリ <app@example.com>"
	return env
}

// 本番は 587 番（STARTTLS）が初期値で、暗号化を必ず使う
func TestLoad_SMTPProduction(t *testing.T) {
	cfg, err := Load(fakeEnv(productionEnv()))

	require.NoError(t, err)
	assert.Equal(t, 587, cfg.SMTP.Port)
	assert.Equal(t, "app@example.com", cfg.SMTP.Username)
	assert.Equal(t, "test-app-password", cfg.SMTP.Password)
	assert.True(t, cfg.SMTP.RequireTLS)
}

// 本番では SMTP_HOST・SMTP_USERNAME・SMTP_PASSWORD・MAIL_FROM が必須（値はエラーに出さない）
func TestLoad_SMTPProductionRequired(t *testing.T) {
	for _, name := range []string{"SMTP_HOST", "SMTP_USERNAME", "SMTP_PASSWORD", "MAIL_FROM"} {
		env := productionEnv()
		delete(env, name)

		_, err := Load(fakeEnv(env))

		require.Error(t, err, name)
		assert.Contains(t, err.Error(), name)
		assert.NotContains(t, err.Error(), "test-app-password")
	}
}
