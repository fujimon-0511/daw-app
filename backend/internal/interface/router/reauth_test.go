package router

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/labstack/echo/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/middleware"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/auth"
)

// 本人確認のやり直し（A-11）と退会（A-16）。14 の 7章、#143

const testUserID = "0193f6a2-0000-7000-8000-000000000001"

var reauthUntil = time.Date(2026, 12, 31, 3, 10, 0, 0, time.UTC)

func (f *fakeAuth) Reauthenticate(_ context.Context, userID, password string) (*auth.Reauth, error) {
	f.reauthUserID, f.reauthPassword = userID, password
	if f.err != nil {
		return nil, f.err
	}
	return &auth.Reauth{Cookie: "reauth-value", ValidUntil: reauthUntil}, nil
}

func (f *fakeAuth) ReauthValidUntil(_, cookie string) *time.Time {
	if cookie != "reauth-value" {
		return nil
	}
	return &reauthUntil
}

func (f *fakeAuth) DeleteAccount(_ context.Context, userID, cookie string) error {
	f.deletedUserID, f.deleteCookie = userID, cookie
	return f.err
}

func (f *fakeAuth) StartGoogleReauth(_ context.Context, userID string) (*auth.GoogleStart, error) {
	f.reauthUserID = userID
	if f.err != nil {
		return nil, f.err
	}
	return &auth.GoogleStart{RedirectURL: "https://google.example.com/auth?reauth", StateCookie: "state-cookie"}, nil
}

func TestReauth(t *testing.T) {
	svc := &fakeAuth{}
	e, logs := newAuthServer(t, svc, true)

	rec := request(e, http.MethodPost, "/api/v1/auth/reauth", `{"password":"secret-password"}`, accessCookie(t, time.Now()))

	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())
	assert.Equal(t, testUserID, svc.reauthUserID)
	assert.Equal(t, "secret-password", svc.reauthPassword)
	ck := cookieByName(rec, "__Host-reauth")
	require.NotNil(t, ck)
	assert.Equal(t, "reauth-value", ck.Value)
	assert.Equal(t, 600, ck.MaxAge)
	assert.Equal(t, "/", ck.Path)
	assert.True(t, ck.HttpOnly)
	assert.True(t, ck.Secure)
	assert.Equal(t, http.SameSiteStrictMode, ck.SameSite)
	assert.NotContains(t, logs.String(), "secret-password")
}

func TestReauth_Failed(t *testing.T) {
	e, _ := newAuthServer(t, &fakeAuth{err: apperror.Unauthenticated(user.CodeInvalidCredentials)}, true)
	rec := request(e, http.MethodPost, "/api/v1/auth/reauth", `{"password":"x"}`, accessCookie(t, time.Now()))
	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.Equal(t, user.CodeInvalidCredentials, errorCode(t, rec))
	assert.Nil(t, cookieByName(rec, "__Host-reauth"))

	// ログインが要る
	rec = request(e, http.MethodPost, "/api/v1/auth/reauth", `{"password":"x"}`)
	assert.Equal(t, apperror.CodeUnauthenticated, errorCode(t, rec))
}

// A-12 は、印があればその期限を返す
func TestGetMe_ReauthValidUntil(t *testing.T) {
	e, _ := newAuthServer(t, &fakeAuth{}, true)
	rec := request(e, http.MethodGet, "/api/v1/me", "", accessCookie(t, time.Now()), &http.Cookie{Name: "__Host-reauth", Value: "reauth-value"})
	require.Equal(t, http.StatusOK, rec.Code)
	var body map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	assert.Equal(t, "2026-12-31T03:10:00Z", body["reauthValidUntil"])
}

func TestDeleteMe(t *testing.T) {
	svc := &fakeAuth{}
	e, _ := newAuthServer(t, svc, true)

	rec := request(e, http.MethodDelete, "/api/v1/me", "", accessCookie(t, time.Now()), &http.Cookie{Name: "__Host-reauth", Value: "reauth-value"})

	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())
	assert.Equal(t, testUserID, svc.deletedUserID)
	assert.Equal(t, "reauth-value", svc.deleteCookie)
	for _, name := range []string{"__Host-access", "__Secure-refresh", "__Host-oauth", "__Host-reauth"} {
		ck := cookieByName(rec, name)
		require.NotNil(t, ck, name)
		assert.Negative(t, ck.MaxAge, name)
	}
}

func TestDeleteMe_Rejected(t *testing.T) {
	svc := &fakeAuth{err: apperror.Forbidden(user.CodeReauthRequired)}
	e, _ := newAuthServer(t, svc, true)
	rec := request(e, http.MethodDelete, "/api/v1/me", "", accessCookie(t, time.Now()))
	assert.Equal(t, http.StatusForbidden, rec.Code)
	assert.Equal(t, user.CodeReauthRequired, errorCode(t, rec))
	assert.Nil(t, cookieByName(rec, "__Host-access"), "断ったときはログインしたまま")

	// ログインしていなければ usecase まで行かない
	svc = &fakeAuth{}
	e, _ = newAuthServer(t, svc, true)
	rec = request(e, http.MethodDelete, "/api/v1/me", "", &http.Cookie{Name: "__Host-reauth", Value: "reauth-value"})
	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.Empty(t, svc.deletedUserID)

	// よそのサイトから送らせる攻撃（CSRF）は断る
	req := httptest.NewRequest(http.MethodDelete, "/api/v1/me", nil)
	req.Header.Set(middleware.HeaderProxySecret, testProxySecret)
	req.Header.Set(echo.HeaderOrigin, "https://evil.example.com")
	req.AddCookie(accessCookie(t, time.Now()))
	res := httptest.NewRecorder()
	e.ServeHTTP(res, req)
	assert.Equal(t, http.StatusForbidden, res.Code)
	assert.Empty(t, svc.deletedUserID)
}

func TestStartGoogle_Reauth(t *testing.T) {
	svc := &fakeAuth{}
	e, _ := newAuthServer(t, svc, true)
	rec := request(e, http.MethodGet, "/api/v1/auth/google/start?purpose=reauth", "", accessCookie(t, time.Now()))
	require.Equal(t, http.StatusFound, rec.Code)
	assert.Equal(t, "https://google.example.com/auth?reauth", rec.Header().Get("Location"))
	assert.Equal(t, testUserID, svc.reauthUserID)
	assert.NotNil(t, cookieByName(rec, "__Host-oauth"))

	// 始められないときは S-12 へ戻す
	e, _ = newAuthServer(t, &fakeAuth{err: apperror.Invalid(user.CodeGoogleAuthFailed, "")}, true)
	rec = request(e, http.MethodGet, "/api/v1/auth/google/start?purpose=reauth", "", accessCookie(t, time.Now()))
	assert.Equal(t, "/settings/delete?error=GOOGLE_AUTH_FAILED", rec.Header().Get("Location"))
}

func TestGoogleCallback_Reauth(t *testing.T) {
	svc := &fakeAuth{googleResult: &auth.GoogleResult{IsReauth: true, Reauth: &auth.Reauth{Cookie: "reauth-value"}}}
	e, _ := newAuthServer(t, svc, true)
	rec := request(e, http.MethodGet, callbackPath+"?code=c&state=s", "", &http.Cookie{Name: "__Host-access", Value: "old-access"})
	require.Equal(t, http.StatusFound, rec.Code)
	assert.Equal(t, "/settings/delete", rec.Header().Get("Location"))
	assert.Equal(t, "reauth-value", cookieByName(rec, "__Host-reauth").Value)
	assert.Nil(t, cookieByName(rec, "__Host-access"), "ログインの Cookie は変えない")
	assert.Nil(t, svc.logoutToken)

	svc = &fakeAuth{googleErrResult: &auth.GoogleResult{IsReauth: true}, err: apperror.Invalid(user.CodeReauthMismatch, "")}
	e, _ = newAuthServer(t, svc, true)
	rec = request(e, http.MethodGet, callbackPath+"?code=c&state=s", "")
	assert.Equal(t, "/settings/delete?error=REAUTH_MISMATCH", rec.Header().Get("Location"))
	assert.Nil(t, cookieByName(rec, "__Host-reauth"))
}

// Google でログインしたら、本人確認の印も付く
func TestGoogleCallback_LoginSetsReauth(t *testing.T) {
	svc := &fakeAuth{googleResult: &auth.GoogleResult{Result: *okResult(), Next: "/songs", TermsAgreed: true, Reauth: &auth.Reauth{Cookie: "reauth-value"}}}
	e, _ := newAuthServer(t, svc, true)
	rec := request(e, http.MethodGet, callbackPath+"?code=c&state=s", "")
	assert.Equal(t, "/songs", rec.Header().Get("Location"))
	assert.Equal(t, "reauth-value", cookieByName(rec, "__Host-reauth").Value)
}

// ログアウトでは、本人確認の印も消す（14 の 3.4：Cookie はすべて消す）
func TestLogout_ClearsReauth(t *testing.T) {
	e, _ := newAuthServer(t, &fakeAuth{}, true)
	rec := post(e, "/api/v1/auth/logout", "")
	require.NotNil(t, cookieByName(rec, "__Host-reauth"))
	assert.Negative(t, cookieByName(rec, "__Host-reauth").MaxAge)
}
