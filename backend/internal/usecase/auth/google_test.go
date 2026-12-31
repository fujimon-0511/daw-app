package auth

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// fakeGoogle は Google の偽物。出たときの値を覚え、決めた人を返す。
type fakeGoogle struct {
	req   port.GoogleAuthRequest
	id    port.GoogleIdentity
	err   error
	calls int
}

func (f *fakeGoogle) AuthURL(_ context.Context, req port.GoogleAuthRequest) (string, error) {
	f.req = req
	return "https://google.example.com/auth?state=" + req.State, nil
}

func (f *fakeGoogle) Exchange(_ context.Context, code, verifier, nonce string) (port.GoogleIdentity, error) {
	f.calls++
	if f.err != nil {
		return port.GoogleIdentity{}, f.err
	}
	if code != "good-code" || verifier != f.req.Verifier || nonce != f.req.Nonce {
		return port.GoogleIdentity{}, errors.New("値が合わない")
	}
	return f.id, nil
}

// fakeSealer は署名の代わりに "sealed:" を付けるだけ（本物は infrastructure のテストで確かめる）。
type fakeSealer struct{}

func (fakeSealer) Seal(p []byte) string { return "sealed:" + string(p) }
func (fakeSealer) Open(v string) ([]byte, error) {
	p, ok := strings.CutPrefix(v, "sealed:")
	if !ok {
		return nil, errors.New("署名が合わない")
	}
	return []byte(p), nil
}

var googleTaro = port.GoogleIdentity{Sub: "google-sub-1", Email: "Taro@Example.com", EmailVerified: true, Name: "テスト 太郎"}

func newGoogleEnv(t *testing.T) (*env, *fakeGoogle) {
	t.Helper()
	e := newEnv(t)
	g := &fakeGoogle{id: googleTaro}
	e.svc.d.Google = g
	e.svc.d.States = fakeSealer{}
	e.svc.d.Reauth = fakeSealer{}
	return e, g
}

// googleLogin は、A-05 で出て A-06 で戻るまでを行う。
func googleLogin(t *testing.T, e *env, g *fakeGoogle, next string) (*GoogleResult, error) {
	t.Helper()
	start, err := e.svc.StartGoogle(context.Background(), next)
	require.NoError(t, err)
	return e.svc.CompleteGoogle(context.Background(), GoogleCallbackInput{
		Code: "good-code", State: g.req.State, StateCookie: start.StateCookie, ClientIP: "203.0.113.5",
	})
}

func requireCode(t *testing.T, err error, code string) {
	t.Helper()
	var ae *apperror.Error
	require.ErrorAs(t, err, &ae)
	assert.Equal(t, code, ae.Code)
}

// 初めての人：確認済み・規約は未同意のユーザーを作り、ログインさせる（14 の 5.3）
func TestCompleteGoogle_NewUser(t *testing.T) {
	e, g := newGoogleEnv(t)

	res, err := googleLogin(t, e, g, "/songs/abc")

	require.NoError(t, err)
	assert.Equal(t, "taro@example.com", res.User.Email)
	assert.Equal(t, "テスト 太郎", res.User.DisplayName)
	assert.Equal(t, "google-sub-1", *res.User.GoogleSub)
	assert.Nil(t, res.User.PasswordHash)
	assert.True(t, res.User.IsVerified())
	assert.Nil(t, res.User.TermsVersion)
	assert.False(t, res.TermsAgreed, "S-13 へ")
	assert.Equal(t, "/songs/abc", res.Next)
	assert.NotEmpty(t, res.Session.AccessToken)
	assert.Len(t, e.users.byID, 1)
}

// 2 回目は同じユーザーでログインする。Google 側でアドレスが変わっても、こちらは変えない
func TestCompleteGoogle_ExistingUser(t *testing.T) {
	e, g := newGoogleEnv(t)
	first, err := googleLogin(t, e, g, "")
	require.NoError(t, err)
	_, err = e.svc.AgreeToTerms(context.Background(), first.User.ID, termsVersion, nil)
	require.NoError(t, err)
	g.id.Email = "changed@example.com"

	res, err := googleLogin(t, e, g, "")

	require.NoError(t, err)
	assert.Equal(t, first.User.ID, res.User.ID)
	assert.Equal(t, "taro@example.com", res.User.Email)
	assert.True(t, res.TermsAgreed)
	assert.Equal(t, DefaultNext, res.Next)
}

// 同じアドレスのメールの人がいるときは、結びつけずに断る（14 の 2.3）
func TestCompleteGoogle_EmailUsesPassword(t *testing.T) {
	e, g := newGoogleEnv(t)
	hash := "hash:password1"
	e.users.byID["u1"] = &user.User{ID: "u1", Email: "taro@example.com", PasswordHash: &hash}

	res, err := googleLogin(t, e, g, "/songs/abc")

	requireCode(t, err, user.CodeEmailUsesPassword)
	assert.Equal(t, "/songs/abc", res.Next, "戻り先は残す")
	assert.Nil(t, e.users.byID["u1"].GoogleSub)
	assert.Empty(t, e.tokens.rows)
}

// 同じアドレスの、別の Google アカウントの人には入れない
func TestCompleteGoogle_OtherGoogleAccount(t *testing.T) {
	e, g := newGoogleEnv(t)
	_, err := googleLogin(t, e, g, "")
	require.NoError(t, err)
	g.id.Sub = "google-sub-2"

	_, err = googleLogin(t, e, g, "")

	requireCode(t, err, user.CodeGoogleAuthFailed)
	assert.Len(t, e.users.byID, 1)
}

func TestCompleteGoogle_Rejected(t *testing.T) {
	tests := []struct {
		name  string
		edit  func(e *env, g *fakeGoogle, in *GoogleCallbackInput)
		code  string
		calls int // Google へ問い合わせた回数
	}{
		{"キャンセル", func(_ *env, _ *fakeGoogle, in *GoogleCallbackInput) { in.Code, in.Error = "", "access_denied" }, user.CodeGoogleAuthFailed, 0},
		{"state が違う", func(_ *env, _ *fakeGoogle, in *GoogleCallbackInput) { in.State = "other" }, user.CodeGoogleAuthFailed, 0},
		{"state が無い", func(_ *env, _ *fakeGoogle, in *GoogleCallbackInput) { in.State = "" }, user.CodeGoogleAuthFailed, 0},
		{"Cookie が無い", func(_ *env, _ *fakeGoogle, in *GoogleCallbackInput) { in.StateCookie = "" }, user.CodeGoogleAuthFailed, 0},
		{"Cookie が書き換えられた", func(_ *env, _ *fakeGoogle, in *GoogleCallbackInput) { in.StateCookie = "x" + in.StateCookie }, user.CodeGoogleAuthFailed, 0},
		{"10 分たった", func(e *env, _ *fakeGoogle, _ *GoogleCallbackInput) { e.clock.Advance(10 * time.Minute) }, user.CodeGoogleAuthFailed, 0},
		{"Google が断った", func(_ *env, g *fakeGoogle, _ *GoogleCallbackInput) { g.err = errors.New("だめ") }, user.CodeGoogleAuthFailed, 1},
		{"アドレスが未確認", func(_ *env, g *fakeGoogle, _ *GoogleCallbackInput) { g.id.EmailVerified = false }, user.CodeGoogleEmailNotVerified, 1},
		{"回数の上限", func(e *env, _ *fakeGoogle, _ *GoogleCallbackInput) { e.limiter.counts["login:ip:203.0.113.5"] = 1000 }, apperror.CodeRateLimited, 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			e, g := newGoogleEnv(t)
			start, err := e.svc.StartGoogle(context.Background(), "")
			require.NoError(t, err)
			in := GoogleCallbackInput{Code: "good-code", State: g.req.State, StateCookie: start.StateCookie, ClientIP: "203.0.113.5"}
			tt.edit(e, g, &in)

			_, err = e.svc.CompleteGoogle(context.Background(), in)

			requireCode(t, err, tt.code)
			assert.Equal(t, tt.calls, g.calls)
			assert.Empty(t, e.users.byID)
			assert.Empty(t, e.tokens.rows)
		})
	}
}

// 設定が無い（手元で値を入れていない）ときは、始められない
func TestStartGoogle_NotConfigured(t *testing.T) {
	e := newEnv(t)
	_, err := e.svc.StartGoogle(context.Background(), "")
	requireCode(t, err, user.CodeGoogleAuthFailed)
}

// 毎回ちがう state・nonce・PKCE の値を使う
func TestStartGoogle_RandomValues(t *testing.T) {
	e, g := newGoogleEnv(t)
	_, err := e.svc.StartGoogle(context.Background(), "")
	require.NoError(t, err)
	first := g.req
	_, err = e.svc.StartGoogle(context.Background(), "")
	require.NoError(t, err)

	seen := map[string]bool{}
	for _, v := range []string{first.State, first.Nonce, first.Verifier, g.req.State, g.req.Nonce, g.req.Verifier} {
		assert.GreaterOrEqual(t, len(v), 43)
		assert.False(t, seen[v])
		seen[v] = true
	}
}

// 初めての人は、同意と一緒に表示名を直せる（14 の 2.2）
func TestAgreeToTerms_WithDisplayName(t *testing.T) {
	e, g := newGoogleEnv(t)
	res, err := googleLogin(t, e, g, "")
	require.NoError(t, err)
	ctx := context.Background()

	me, err := e.svc.GetMe(ctx, res.User.ID)
	require.NoError(t, err)
	assert.False(t, me.TermsAgreedBefore)

	bad := strings.Repeat("あ", 31)
	_, err = e.svc.AgreeToTerms(ctx, res.User.ID, termsVersion, &bad)
	requireCode(t, err, apperror.CodeValidation)
	assert.Nil(t, e.users.byID[res.User.ID].TermsVersion, "表示名がだめなら同意も記録しない")

	name := " ペンネーム "
	me, err = e.svc.AgreeToTerms(ctx, res.User.ID, termsVersion, &name)
	require.NoError(t, err)
	assert.Equal(t, "ペンネーム", me.User.DisplayName)
	assert.True(t, me.TermsAgreed)
	assert.True(t, me.TermsAgreedBefore)
	assert.Equal(t, "ペンネーム", e.users.byID[res.User.ID].DisplayName)
}

// 同じ人がほぼ同時に 2 回来たら、先に作られたほうでログインする
type racingUsers struct {
	*fakeUsers
	missed bool
}

func (r *racingUsers) FindByGoogleSub(ctx context.Context, sub string) (*user.User, error) {
	if !r.missed {
		r.missed = true
		return nil, nil // 1 回目はまだ無い（このあと、もう片方が先に作る）
	}
	return r.fakeUsers.FindByGoogleSub(ctx, sub)
}

func TestCompleteGoogle_ConcurrentCreate(t *testing.T) {
	e, g := newGoogleEnv(t)
	first, err := googleLogin(t, e, g, "")
	require.NoError(t, err)
	e.svc.d.Users = &racingUsers{fakeUsers: e.users}

	res, err := googleLogin(t, e, g, "")

	require.NoError(t, err)
	assert.Equal(t, first.User.ID, res.User.ID)
	assert.Len(t, e.users.byID, 1)
}

// ログイン以外の目的で作った Cookie は、ログインに使えない（#143 で reauth を足すときのため）
func TestCompleteGoogle_OtherPurpose(t *testing.T) {
	e, g := newGoogleEnv(t)
	start, err := e.svc.StartGoogle(context.Background(), "")
	require.NoError(t, err)
	_, err = e.svc.CompleteGoogle(context.Background(), GoogleCallbackInput{
		Code: "good-code", State: g.req.State, ClientIP: "203.0.113.5",
		StateCookie: strings.Replace(start.StateCookie, `"purpose":"login"`, `"purpose":"reauth"`, 1),
	})
	requireCode(t, err, user.CodeGoogleAuthFailed)
	assert.Zero(t, g.calls)
}

func TestSafeNext(t *testing.T) {
	for _, ok := range []string{"/songs", "/songs/abc?tab=1#x", "/", "/verify-email"} {
		assert.Equal(t, ok, SafeNext(ok))
	}
	for _, ng := range []string{
		"", "songs", "https://evil.example.com", "//evil.example.com", `/\evil.example.com`, "/a\nb", "/login", "/signup?next=/x",
		"/terms/agree", "/settings/delete", "/goodbye", "/api/v1/auth/google/start", "/" + strings.Repeat("a", 1024),
	} {
		assert.Equal(t, DefaultNext, SafeNext(ng), ng)
	}
}
