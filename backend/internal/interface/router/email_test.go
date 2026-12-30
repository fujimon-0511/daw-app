package router

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/auth"
)

// メール確認・パスワード再設定（#61。A-07〜A-10）のハンドラーのテスト。

func (f *fakeAuth) VerifyEmail(_ context.Context, token string) (*auth.Result, error) {
	f.verifyToken = token
	return f.result, f.err
}

func (f *fakeAuth) ResendVerification(_ context.Context, userID string) (bool, error) {
	f.resendUserID = userID
	return f.alreadyVerified, f.err
}

func (f *fakeAuth) ForgotPassword(_ context.Context, email, clientIP string) error {
	f.forgotEmail = email
	f.forgotIP = clientIP
	return f.err
}

func (f *fakeAuth) ResetPassword(_ context.Context, token, password string) error {
	f.resetToken = token
	f.resetPassword = password
	return f.err
}

// A-07：確認できたら 200 と自分の情報を返し、確認した人でログインした Cookie を設定する（14 の 4.3）
func TestVerifyEmail_SetsCookies(t *testing.T) {
	res := okResult()
	now := time.Now()
	res.User.EmailVerifiedAt = &now
	svc := &fakeAuth{result: res}
	e, logs := newAuthServer(t, svc, true)

	rec := post(e, "/api/v1/auth/email/verify", `{"token":"verify-token-value"}`)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.JSONEq(t, `{"id":"0193f6a2-0000-7000-8000-000000000001","email":"user@example.com","displayName":"テスト","emailVerified":true}`, rec.Body.String())
	assert.Equal(t, "verify-token-value", svc.verifyToken)
	access := cookieByName(rec, "__Host-access")
	require.NotNil(t, access)
	assert.Equal(t, "access-token-value", access.Value)
	require.NotNil(t, cookieByName(rec, "__Secure-refresh"))
	assert.NotContains(t, logs.String(), "verify-token-value", "トークンはログに出さない")
}

// A-07：ほかの人でログイン中なら、その端末のログインを終えてから切り替える（14 の 4.3）
func TestVerifyEmail_LogsOutPreviousSession(t *testing.T) {
	svc := &fakeAuth{result: okResult()}
	e, _ := newAuthServer(t, svc, true)

	rec := post(e, "/api/v1/auth/email/verify", `{"token":"t"}`, &http.Cookie{Name: "__Host-access", Value: "old-access"})

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.NotNil(t, svc.logoutToken)
	assert.Equal(t, "old-access", *svc.logoutToken)
}

// A-07：期限切れ・使用済み・見つからない → 400 EMAIL_TOKEN_INVALID。Cookie は変えない
func TestVerifyEmail_Invalid(t *testing.T) {
	svc := &fakeAuth{err: apperror.Invalid(user.CodeEmailTokenInvalid, "使えないリンクです")}
	e, _ := newAuthServer(t, svc, true)

	rec := post(e, "/api/v1/auth/email/verify", `{"token":"t"}`)

	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, user.CodeEmailTokenInvalid, errorCode(t, rec))
	assert.Nil(t, cookieByName(rec, "__Host-access"))
}

// A-08：ログインが要る
func TestResendVerification_RequiresLogin(t *testing.T) {
	svc := &fakeAuth{}
	e, _ := newAuthServer(t, svc, true)

	rec := post(e, "/api/v1/auth/email/verify/resend", "")

	require.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.Empty(t, svc.resendUserID)
}

// A-08：送った（alreadyVerified=false）か、確認済み（true）かを返す
func TestResendVerification(t *testing.T) {
	for _, already := range []bool{false, true} {
		svc := &fakeAuth{alreadyVerified: already}
		e, _ := newAuthServer(t, svc, true)

		rec := request(e, http.MethodPost, "/api/v1/auth/email/verify/resend", "", accessCookie(t, time.Now()))

		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		if already {
			assert.JSONEq(t, `{"alreadyVerified":true}`, rec.Body.String())
		} else {
			assert.JSONEq(t, `{"alreadyVerified":false}`, rec.Body.String())
		}
		assert.Equal(t, "0193f6a2-0000-7000-8000-000000000001", svc.resendUserID)
	}
}

// A-09：いつも 202（登録の有無を知られないため。14 の 6.3）
func TestForgotPassword_Accepted(t *testing.T) {
	svc := &fakeAuth{}
	e, logs := newAuthServer(t, svc, true)

	rec := post(e, "/api/v1/auth/password/forgot", `{"email":"user@example.com"}`)

	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())
	assert.Equal(t, "user@example.com", svc.forgotEmail)
	assert.Equal(t, "203.0.113.5", svc.forgotIP, "利用者の IP で数える（空だと全員が 1 つの枠を分け合う）")
	assert.NotContains(t, logs.String(), "user@example.com", "メールアドレスはログに出さない")
}

func TestForgotPassword_BadJSON(t *testing.T) {
	e, _ := newAuthServer(t, &fakeAuth{}, true)

	rec := post(e, "/api/v1/auth/password/forgot", `{`)

	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, apperror.CodeValidation, errorCode(t, rec))
}

// A-10：設定できたら 204 と、この端末の Cookie も消す（すべての端末をログアウト。14 の 3.4）
func TestResetPassword_ClearsCookies(t *testing.T) {
	svc := &fakeAuth{}
	e, logs := newAuthServer(t, svc, true)

	rec := post(e, "/api/v1/auth/password/reset", `{"token":"reset-token-value","password":"new-password"}`,
		&http.Cookie{Name: "__Host-access", Value: "old-access"})

	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())
	assert.Equal(t, "reset-token-value", svc.resetToken)
	assert.Equal(t, "new-password", svc.resetPassword)
	access := cookieByName(rec, "__Host-access")
	require.NotNil(t, access)
	assert.Less(t, access.MaxAge, 0, "Cookie を消す")
	refresh := cookieByName(rec, "__Secure-refresh")
	require.NotNil(t, refresh)
	assert.Less(t, refresh.MaxAge, 0)
	assert.NotContains(t, logs.String(), "reset-token-value")
	assert.NotContains(t, logs.String(), "new-password")
}

func TestResetPassword_Invalid(t *testing.T) {
	svc := &fakeAuth{err: apperror.Invalid(user.CodeEmailTokenInvalid, "使えないリンクです")}
	e, _ := newAuthServer(t, svc, true)

	rec := post(e, "/api/v1/auth/password/reset", `{"token":"t","password":"new-password"}`)

	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, user.CodeEmailTokenInvalid, errorCode(t, rec))
}
