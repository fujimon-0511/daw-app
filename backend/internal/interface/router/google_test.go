package router

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/auth"
)

func (f *fakeAuth) StartGoogle(_ context.Context, next string) (*auth.GoogleStart, error) {
	f.googleNext = next
	if f.err != nil {
		return nil, f.err
	}
	return &auth.GoogleStart{RedirectURL: "https://google.example.com/auth", StateCookie: "state-cookie"}, nil
}

func (f *fakeAuth) CompleteGoogle(_ context.Context, in auth.GoogleCallbackInput) (*auth.GoogleResult, error) {
	f.googleIn = in
	if f.err != nil {
		if f.googleErrResult != nil {
			return f.googleErrResult, f.err
		}
		return &auth.GoogleResult{Next: "/songs/abc"}, f.err
	}
	return f.googleResult, nil
}

const callbackPath = "/api/v1/auth/google/callback"

func TestStartGoogle(t *testing.T) {
	svc := &fakeAuth{}
	e, _ := newAuthServer(t, svc, true)

	rec := request(e, http.MethodGet, "/api/v1/auth/google/start?next=%2Fsongs%2Fabc", "")

	require.Equal(t, http.StatusFound, rec.Code)
	assert.Equal(t, "https://google.example.com/auth", rec.Header().Get("Location"))
	assert.Equal(t, "/songs/abc", svc.googleNext)
	ck := cookieByName(rec, "__Host-oauth")
	require.NotNil(t, ck)
	assert.Equal(t, "state-cookie", ck.Value)
	assert.Equal(t, "/", ck.Path)
	assert.Equal(t, 600, ck.MaxAge)
	assert.True(t, ck.HttpOnly)
	assert.True(t, ck.Secure)
	assert.Equal(t, http.SameSiteLaxMode, ck.SameSite)
}

// 始められないときは、戻り先を残してログイン画面へ
func TestStartGoogle_Failed(t *testing.T) {
	e, _ := newAuthServer(t, &fakeAuth{err: apperror.Invalid(user.CodeGoogleAuthFailed, "")}, true)
	rec := request(e, http.MethodGet, "/api/v1/auth/google/start?next=//evil.example.com", "")
	require.Equal(t, http.StatusFound, rec.Code)
	assert.Equal(t, "/login?error=GOOGLE_AUTH_FAILED", rec.Header().Get("Location"))
	assert.Nil(t, cookieByName(rec, "__Host-oauth"))
}

func TestGoogleCallback(t *testing.T) {
	for _, tt := range []struct {
		name     string
		agreed   bool
		next     string
		location string
	}{
		{"同意済みは戻り先へ", true, "/songs/abc", "/songs/abc"},
		{"未同意は S-13 へ（戻り先を引き継ぐ）", false, "/songs/abc?x=1", "/terms/agree?next=" + url.QueryEscape("/songs/abc?x=1")},
		{"未同意で戻り先なし", false, "/songs", "/terms/agree"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			svc := &fakeAuth{googleResult: &auth.GoogleResult{Result: *okResult(), Next: tt.next, TermsAgreed: tt.agreed}}
			e, logs := newAuthServer(t, svc, true)

			rec := request(e, http.MethodGet, callbackPath+"?code=secret-code&state=secret-state", "",
				&http.Cookie{Name: "__Host-oauth", Value: "state-cookie"}, &http.Cookie{Name: "__Host-access", Value: "old-access"})

			require.Equal(t, http.StatusFound, rec.Code)
			assert.Equal(t, tt.location, rec.Header().Get("Location"))
			assert.Equal(t, "secret-code", svc.googleIn.Code)
			assert.Equal(t, "secret-state", svc.googleIn.State)
			assert.Equal(t, "state-cookie", svc.googleIn.StateCookie)
			require.NotNil(t, cookieByName(rec, "__Host-access"))
			assert.Equal(t, "access-token-value", cookieByName(rec, "__Host-access").Value)
			require.NotNil(t, cookieByName(rec, "__Host-oauth"))
			assert.Negative(t, cookieByName(rec, "__Host-oauth").MaxAge, "途中の情報は消す")
			require.NotNil(t, svc.logoutToken, "前のログインは終える")
			assert.Equal(t, "old-access", *svc.logoutToken)
			assert.NotContains(t, logs.String(), "secret-code")
			assert.NotContains(t, logs.String(), "secret-state")
		})
	}
}

func TestGoogleCallback_Errors(t *testing.T) {
	for _, tt := range []struct {
		err  error
		code string
	}{
		{apperror.Invalid(user.CodeGoogleAuthFailed, ""), "GOOGLE_AUTH_FAILED"},
		{apperror.Invalid(user.CodeGoogleEmailNotVerified, ""), "GOOGLE_EMAIL_NOT_VERIFIED"},
		{apperror.Conflict(user.CodeEmailUsesPassword), "EMAIL_USES_PASSWORD"},
		{apperror.RateLimitedFor(time.Minute), "RATE_LIMITED"},
		{errors.New("DB の不調"), "GOOGLE_AUTH_FAILED"},
	} {
		t.Run(tt.code, func(t *testing.T) {
			e, _ := newAuthServer(t, &fakeAuth{err: tt.err}, true)
			rec := request(e, http.MethodGet, callbackPath+"?code=c&state=s", "")
			require.Equal(t, http.StatusFound, rec.Code)
			assert.Equal(t, "/login?error="+tt.code+"&next=%2Fsongs%2Fabc", rec.Header().Get("Location"))
			assert.Nil(t, cookieByName(rec, "__Host-access"))
			assert.Negative(t, cookieByName(rec, "__Host-oauth").MaxAge)
		})
	}
}
