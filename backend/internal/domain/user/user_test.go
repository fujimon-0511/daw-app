package user

import (
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
)

func TestNormalizeEmail(t *testing.T) {
	assert.Equal(t, "user@example.com", NormalizeEmail("  User@Example.COM \n"))
}

// 登録の入力チェック（13 の 6章、14 の 6.1）
func TestValidateRegistration(t *testing.T) {
	ok := func() (string, string, string) { return "user@example.com", "password1", "テスト" }

	email, pw, name := ok()
	require.NoError(t, ValidateRegistration(email, pw, name))

	tests := []struct {
		name   string
		email  string
		pw     string
		disp   string
		field  string
		reason string
	}{
		{"メールが空", "", "password1", "テスト", "email", apperror.ReasonRequired},
		{"@ が無い", "user.example.com", "password1", "テスト", "email", apperror.ReasonInvalidFormat},
		{"@ が 2 つ", "a@b@example.com", "password1", "テスト", "email", apperror.ReasonInvalidFormat},
		{"@ の前が空", "@example.com", "password1", "テスト", "email", apperror.ReasonInvalidFormat},
		{"@ の後が空", "user@", "password1", "テスト", "email", apperror.ReasonInvalidFormat},
		{"空白を含む", "us er@example.com", "password1", "テスト", "email", apperror.ReasonInvalidFormat},
		{"長すぎるメール", strings.Repeat("a", 243) + "@example.com", "password1", "テスト", "email", apperror.ReasonTooLong},
		{"パスワードが空", "user@example.com", "", "テスト", "password", apperror.ReasonRequired},
		{"パスワードが 7 文字", "user@example.com", "passwor", "テスト", "password", apperror.ReasonTooShort},
		// bcrypt は 72 バイトより後ろを無視するので、それを超えるものは受け付けない
		{"パスワードが 73 バイト", "user@example.com", strings.Repeat("a", 73), "テスト", "password", apperror.ReasonTooLong},
		{"日本語 25 文字（75 バイト）", "user@example.com", strings.Repeat("あ", 25), "テスト", "password", apperror.ReasonTooLong},
		{"表示名が空", "user@example.com", "password1", "", "displayName", apperror.ReasonRequired},
		{"表示名が空白だけ", "user@example.com", "password1", "   ", "displayName", apperror.ReasonRequired},
		{"表示名が 31 文字", "user@example.com", "password1", strings.Repeat("あ", 31), "displayName", apperror.ReasonTooLong},
		{"表示名に改行", "user@example.com", "password1", "テ\nスト", "displayName", apperror.ReasonInvalidFormat},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := ValidateRegistration(NormalizeEmail(tt.email), tt.pw, NormalizeDisplayName(tt.disp))

			appErr, ok := apperror.As(err)
			require.True(t, ok)
			assert.Equal(t, apperror.CodeValidation, appErr.Code)
			assert.Contains(t, appErr.Details, apperror.Detail{Field: tt.field, Reason: tt.reason})
		})
	}

	// ちょうどの長さは通る
	require.NoError(t, ValidateRegistration("user@example.com", strings.Repeat("a", 72), strings.Repeat("あ", 30)))
	require.NoError(t, ValidateRegistration("user@example.com", strings.Repeat("あ", 8), "a"))
}

func TestUser_State(t *testing.T) {
	now := time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)
	hash := "$2a$12$xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
	sub := "google-sub"
	version := "1.0"
	verifiedAt := now.Add(-time.Hour)

	pw := &User{PasswordHash: &hash, CreatedAt: now.Add(-25 * time.Hour)}
	assert.True(t, pw.HasPassword())
	assert.False(t, pw.IsVerified())
	assert.True(t, pw.StaleUnverified(now), "確認しないまま 24 時間を過ぎた")
	assert.False(t, (&User{PasswordHash: &hash, CreatedAt: now.Add(-23 * time.Hour)}).StaleUnverified(now))
	assert.False(t, (&User{PasswordHash: &hash, CreatedAt: now.Add(-25 * time.Hour), EmailVerifiedAt: &verifiedAt}).StaleUnverified(now))

	google := &User{GoogleSub: &sub}
	assert.False(t, google.HasPassword())
	assert.Equal(t, LoginMethodGoogle, google.LoginMethod())
	assert.Equal(t, LoginMethodPassword, pw.LoginMethod())

	assert.False(t, pw.AgreedTo("1.0"))
	agreed := &User{TermsVersion: &version}
	assert.True(t, agreed.AgreedTo("1.0"))
	assert.False(t, agreed.AgreedTo("1.1"), "版が上がったら同意し直す")
}

func TestValidateDisplayName(t *testing.T) {
	require.NoError(t, ValidateDisplayName("新しい名前"))
	appErr, ok := apperror.As(ValidateDisplayName(""))
	require.True(t, ok)
	assert.Equal(t, []apperror.Detail{{Field: "displayName", Reason: apperror.ReasonRequired}}, appErr.Details)
}

// Google の名前から、使える表示名を作る（14 の 2.2）
func TestDisplayNameFromGoogle(t *testing.T) {
	assert.Equal(t, "太郎", DisplayNameFromGoogle(" 太郎 "))
	assert.Equal(t, "ユーザー", DisplayNameFromGoogle("  "))
	assert.Equal(t, "ab", DisplayNameFromGoogle("a\nb"))
	long := DisplayNameFromGoogle(strings.Repeat("あ", 40))
	assert.Equal(t, strings.Repeat("あ", 30), long)
	assert.NoError(t, ValidateDisplayName(long))
}
