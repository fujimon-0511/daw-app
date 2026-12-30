package auth

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
)

// 退会の前の本人確認と、退会（A-11・A-16、14 の 7章、#143）

const (
	mailUserID  = "0193f6a2-0000-7000-8000-0000000000a1"
	otherUserID = "0193f6a2-0000-7000-8000-0000000000b2"
)

func newReauthEnv(t *testing.T) (*env, *fakeGoogle) {
	t.Helper()
	e, g := newGoogleEnv(t)
	e.svc.d.Reauth = fakeSealer{}
	hash := "hash:password1"
	e.users.byID[mailUserID] = &user.User{ID: mailUserID, Email: "mail@example.com", PasswordHash: &hash}
	e.users.byID[otherUserID] = &user.User{ID: otherUserID, Email: "other@example.com", PasswordHash: &hash}
	return e, g
}

func TestReauthenticate(t *testing.T) {
	e, _ := newReauthEnv(t)
	ctx := context.Background()

	r, err := e.svc.Reauthenticate(ctx, mailUserID, "password1")

	require.NoError(t, err)
	want := e.clock.Now().Add(10 * time.Minute)
	assert.True(t, r.ValidUntil.Equal(want))
	got := e.svc.ReauthValidUntil(mailUserID, r.Cookie)
	require.NotNil(t, got)
	assert.True(t, got.Equal(want))
	// 規約に同意していなくてもよい（14 の 8.1）
	assert.Nil(t, e.users.byID[mailUserID].TermsVersion)
}

func TestReauthenticate_Rejected(t *testing.T) {
	ctx := context.Background()
	e, g := newReauthEnv(t)

	_, err := e.svc.Reauthenticate(ctx, mailUserID, "wrong-password")
	requireCode(t, err, user.CodeInvalidCredentials)
	_, err = e.svc.Reauthenticate(ctx, mailUserID, "")
	requireCode(t, err, user.CodeInvalidCredentials)
	_, err = e.svc.Reauthenticate(ctx, "0193f6a2-0000-7000-8000-00000000dead", "password1")
	requireCode(t, err, apperror.CodeUnauthenticated)

	// Google の人はパスワードを持たない
	res, err := googleLogin(t, e, g, "")
	require.NoError(t, err)
	_, err = e.svc.Reauthenticate(ctx, res.User.ID, "password1")
	requireCode(t, err, user.CodePasswordNotSet)
}

// 5 回/15 分まで（13 の 7.1）。正しいパスワードでも、上限を超えたら通さない
func TestReauthenticate_RateLimited(t *testing.T) {
	e, _ := newReauthEnv(t)
	ctx := context.Background()
	for range 5 {
		_, err := e.svc.Reauthenticate(ctx, mailUserID, "wrong-password")
		requireCode(t, err, user.CodeInvalidCredentials)
	}
	_, err := e.svc.Reauthenticate(ctx, mailUserID, "password1")
	requireCode(t, err, apperror.CodeRateLimited)
	// ほかの人には影響しない
	_, err = e.svc.Reauthenticate(ctx, otherUserID, "password1")
	require.NoError(t, err)
}

func TestReauthValidUntil_Invalid(t *testing.T) {
	e, _ := newReauthEnv(t)
	r, err := e.svc.Reauthenticate(context.Background(), mailUserID, "password1")
	require.NoError(t, err)

	assert.Nil(t, e.svc.ReauthValidUntil(mailUserID, ""), "Cookie が無い")
	assert.Nil(t, e.svc.ReauthValidUntil(mailUserID, "x"+r.Cookie), "署名が合わない")
	assert.Nil(t, e.svc.ReauthValidUntil(otherUserID, r.Cookie), "別の人の印")
	assert.Nil(t, e.svc.ReauthValidUntil("", r.Cookie))
	e.clock.Advance(10 * time.Minute)
	assert.Nil(t, e.svc.ReauthValidUntil(mailUserID, r.Cookie), "10 分たった")
}

func TestDeleteAccount(t *testing.T) {
	e, _ := newReauthEnv(t)
	ctx := context.Background()
	r, err := e.svc.Reauthenticate(ctx, mailUserID, "password1")
	require.NoError(t, err)

	require.NoError(t, e.svc.DeleteAccount(ctx, mailUserID, r.Cookie))

	assert.NotContains(t, e.users.byID, mailUserID)
	assert.Contains(t, e.users.byID, otherUserID, "ほかの人は消えない")
	_, err = e.svc.GetMe(ctx, mailUserID)
	requireCode(t, err, apperror.CodeUnauthenticated)
}

func TestDeleteAccount_ReauthRequired(t *testing.T) {
	e, _ := newReauthEnv(t)
	ctx := context.Background()
	mine, err := e.svc.Reauthenticate(ctx, mailUserID, "password1")
	require.NoError(t, err)

	requireCode(t, e.svc.DeleteAccount(ctx, mailUserID, ""), user.CodeReauthRequired)
	requireCode(t, e.svc.DeleteAccount(ctx, otherUserID, mine.Cookie), user.CodeReauthRequired)
	e.clock.Advance(10 * time.Minute)
	requireCode(t, e.svc.DeleteAccount(ctx, mailUserID, mine.Cookie), user.CodeReauthRequired)
	assert.Len(t, e.users.byID, 2, "だれも消えない")
}

// Google でログインした直後は、本人確認の印も付く（14 の 7章）
func TestCompleteGoogle_SetsReauth(t *testing.T) {
	e, g := newReauthEnv(t)
	res, err := googleLogin(t, e, g, "")
	require.NoError(t, err)
	require.NotNil(t, res.Reauth)
	assert.NotNil(t, e.svc.ReauthValidUntil(res.User.ID, res.Reauth.Cookie))
}

func googleReauth(t *testing.T, e *env, g *fakeGoogle, userID string) (*GoogleResult, error) {
	t.Helper()
	start, err := e.svc.StartGoogleReauth(context.Background(), userID)
	require.NoError(t, err)
	assert.True(t, g.req.ForceLogin, "Google にもう一度ログインを求める")
	return e.svc.CompleteGoogle(context.Background(), GoogleCallbackInput{
		Code: "good-code", State: g.req.State, StateCookie: start.StateCookie, ClientIP: "203.0.113.5",
	})
}

func TestGoogleReauth(t *testing.T) {
	e, g := newReauthEnv(t)
	login, err := googleLogin(t, e, g, "")
	require.NoError(t, err)
	tokens := e.tokens.userCount(login.User.ID)
	e.clock.Advance(time.Hour)

	res, err := googleReauth(t, e, g, login.User.ID)

	require.NoError(t, err)
	assert.True(t, res.IsReauth)
	assert.Empty(t, res.Session.AccessToken, "ログインし直しにはしない")
	assert.Equal(t, tokens, e.tokens.userCount(login.User.ID))
	require.NotNil(t, res.Reauth)
	require.NoError(t, e.svc.DeleteAccount(context.Background(), login.User.ID, res.Reauth.Cookie))
}

// 別の Google アカウントを選んだら REAUTH_MISMATCH。新しいユーザーも作らない
func TestGoogleReauth_Mismatch(t *testing.T) {
	e, g := newReauthEnv(t)
	login, err := googleLogin(t, e, g, "")
	require.NoError(t, err)
	before := len(e.users.byID)
	g.id.Sub, g.id.Email = "google-sub-2", "someone@example.com"

	res, err := googleReauth(t, e, g, login.User.ID)

	requireCode(t, err, user.CodeReauthMismatch)
	assert.True(t, res.IsReauth, "S-12 へ戻すため")
	assert.Nil(t, res.Reauth)
	assert.Len(t, e.users.byID, before)
}

func TestGoogleReauth_Rejected(t *testing.T) {
	e, g := newReauthEnv(t)
	login, err := googleLogin(t, e, g, "")
	require.NoError(t, err)
	ctx := context.Background()

	_, err = e.svc.StartGoogleReauth(ctx, "")
	requireCode(t, err, apperror.CodeUnauthenticated)

	// キャンセル
	start, err := e.svc.StartGoogleReauth(ctx, login.User.ID)
	require.NoError(t, err)
	res, err := e.svc.CompleteGoogle(ctx, GoogleCallbackInput{Error: "access_denied", State: g.req.State, StateCookie: start.StateCookie})
	requireCode(t, err, user.CodeGoogleAuthFailed)
	assert.True(t, res.IsReauth)

	// 回数の上限（同じユーザー）
	e.limiter.counts["reauth:user:"+login.User.ID] = 5
	calls := g.calls
	res, err = googleReauth(t, e, g, login.User.ID)
	requireCode(t, err, apperror.CodeRateLimited)
	assert.True(t, res.IsReauth)
	assert.Equal(t, calls, g.calls, "Google へ問い合わせない")
}
