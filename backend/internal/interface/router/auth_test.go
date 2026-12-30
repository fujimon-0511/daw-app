package router

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/labstack/echo/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/ratelimit"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/httperr"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/middleware"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/auth"
)

// fakeAuth は auth の usecase の偽物。受け取った値を覚え、決めた結果を返す。
type fakeAuth struct {
	registerIn  auth.RegisterInput
	loginIn     auth.LoginInput
	logoutToken *string
	result      *auth.Result
	err         error

	refreshToken  string
	refreshResult *auth.RefreshResult
	meUserID      string
	newName       string
	agreedVersion string

	// メール確認・再設定（#61）
	verifyToken     string
	resendUserID    string
	alreadyVerified bool
	forgotEmail     string
	forgotIP        string
	resetToken      string
	resetPassword   string

	// Google ログイン（#60）
	googleNext   string
	googleIn     auth.GoogleCallbackInput
	googleResult *auth.GoogleResult
	agreedName   *string
	// 失敗したときに返す結果（無ければ戻り先だけ）
	googleErrResult *auth.GoogleResult

	// 本人確認のやり直し・退会（#143）
	reauthUserID   string
	reauthPassword string
	deletedUserID  string
	deleteCookie   string
}

func (f *fakeAuth) Register(_ context.Context, in auth.RegisterInput) (*auth.Result, error) {
	f.registerIn = in
	return f.result, f.err
}

func (f *fakeAuth) Login(_ context.Context, in auth.LoginInput) (*auth.Result, error) {
	f.loginIn = in
	return f.result, f.err
}

func (f *fakeAuth) Logout(_ context.Context, token string) error {
	f.logoutToken = &token
	return f.err
}

func okResult() *auth.Result {
	return &auth.Result{
		User: &user.User{ID: "0193f6a2-0000-7000-8000-000000000001", Email: "user@example.com", DisplayName: "テスト"},
		Session: auth.Session{
			AccessToken:      "access-token-value",
			RefreshToken:     "refresh-token-value",
			SessionID:        "family",
			RefreshExpiresAt: time.Now().Add(30 * 24 * time.Hour),
		},
	}
}

func newAuthServer(t *testing.T, svc *fakeAuth, secure bool) (*echo.Echo, *bytes.Buffer) {
	t.Helper()
	logs := &bytes.Buffer{}
	logger := slog.New(slog.NewJSONHandler(logs, nil))
	e := New(logger, Deps{
		DB:             &fakeDB{},
		GeneralLimiter: ratelimit.NewMemory(1000, time.Now),
		Auth:           svc,
		AccessVerifier: testJWT,
		CookieSecure:   secure,
		ProxySecrets:   []string{testProxySecret},
		AppOrigin:      testAppOrigin,
	})
	return e, logs
}

func post(e *echo.Echo, path, body string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	req.Header.Set(middleware.HeaderProxySecret, testProxySecret)
	req.Header.Set(middleware.HeaderClientIP, "203.0.113.5")
	req.Header.Set(echo.HeaderOrigin, testAppOrigin)
	for _, c := range cookies {
		req.AddCookie(c)
	}
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

func cookieByName(rec *httptest.ResponseRecorder, name string) *http.Cookie {
	for _, c := range rec.Result().Cookies() {
		if c.Name == name {
			return c
		}
	}
	return nil
}

// 登録すると 201 と自分の情報を返し、ログインの Cookie を 2 つ設定する（14 の 3.2・4.1）
func TestRegister_SetsCookies(t *testing.T) {
	svc := &fakeAuth{result: okResult()}
	e, logs := newAuthServer(t, svc, true)

	rec := post(e, "/api/v1/auth/register", `{"email":"user@example.com","password":"password1","displayName":"テスト","termsVersion":"1.0"}`)

	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	assert.JSONEq(t, `{"id":"0193f6a2-0000-7000-8000-000000000001","email":"user@example.com","displayName":"テスト","emailVerified":false}`, rec.Body.String())
	assert.Equal(t, auth.RegisterInput{Email: "user@example.com", Password: "password1", DisplayName: "テスト", TermsVersion: "1.0", ClientIP: "203.0.113.5"}, svc.registerIn)

	access := cookieByName(rec, "__Host-access")
	require.NotNil(t, access)
	assert.Equal(t, "access-token-value", access.Value)
	assert.Equal(t, "/", access.Path)
	assert.True(t, access.HttpOnly)
	assert.True(t, access.Secure)
	assert.Equal(t, http.SameSiteLaxMode, access.SameSite)
	assert.Equal(t, 30*24*60*60, access.MaxAge)
	assert.Empty(t, access.Domain, "__Host- は Domain を付けない")

	refresh := cookieByName(rec, "__Secure-refresh")
	require.NotNil(t, refresh)
	assert.Equal(t, "refresh-token-value", refresh.Value)
	assert.Equal(t, "/api/v1/auth/refresh", refresh.Path, "更新の API にだけ送る")
	assert.True(t, refresh.HttpOnly)
	assert.True(t, refresh.Secure)
	assert.Equal(t, http.SameSiteLaxMode, refresh.SameSite)

	// パスワード・トークンはログに出さない（13 の 8.1）
	assert.NotContains(t, logs.String(), "password1")
	assert.NotContains(t, logs.String(), "access-token-value")
	assert.NotContains(t, logs.String(), "refresh-token-value")
	assert.NotContains(t, logs.String(), "user@example.com")
}

// 手元（http://localhost）では Secure と名前の頭を外す（14 の 3.2）
func TestRegister_LocalCookies(t *testing.T) {
	e, _ := newAuthServer(t, &fakeAuth{result: okResult()}, false)

	rec := post(e, "/api/v1/auth/login", `{"email":"user@example.com","password":"password1"}`)

	require.Equal(t, http.StatusOK, rec.Code)
	access := cookieByName(rec, "access")
	require.NotNil(t, access)
	assert.False(t, access.Secure)
	assert.True(t, access.HttpOnly)
	require.NotNil(t, cookieByName(rec, "refresh"))
}

// usecase のエラーは 13 の 5.1 の形で返し、Cookie は設定しない
func TestLogin_InvalidCredentials(t *testing.T) {
	e, _ := newAuthServer(t, &fakeAuth{err: apperror.Unauthenticated(user.CodeInvalidCredentials)}, true)

	rec := post(e, "/api/v1/auth/login", `{"email":"user@example.com","password":"wrong"}`)

	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	var body httperr.Body
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	assert.Equal(t, user.CodeInvalidCredentials, body.Error.Code)
	assert.Empty(t, rec.Result().Cookies())
}

// JSON として読めない本文は 400 VALIDATION_ERROR
func TestLogin_BadJSON(t *testing.T) {
	e, _ := newAuthServer(t, &fakeAuth{result: okResult()}, true)

	rec := post(e, "/api/v1/auth/login", `{"email":`)

	assert.Equal(t, http.StatusBadRequest, rec.Code)
	var body httperr.Body
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	assert.Equal(t, apperror.CodeValidation, body.Error.Code)
}

// ログアウトは、アクセストークンの Cookie を usecase に渡し、Cookie を 2 つとも消して 204（14 の 3.4）
func TestLogout_ClearsCookies(t *testing.T) {
	svc := &fakeAuth{}
	e, _ := newAuthServer(t, svc, true)

	rec := post(e, "/api/v1/auth/logout", "", &http.Cookie{Name: "__Host-access", Value: "old-access"})

	assert.Equal(t, http.StatusNoContent, rec.Code)
	require.NotNil(t, svc.logoutToken)
	assert.Equal(t, "old-access", *svc.logoutToken)
	for _, name := range []string{"__Host-access", "__Secure-refresh"} {
		c := cookieByName(rec, name)
		require.NotNil(t, c, name)
		assert.Empty(t, c.Value)
		assert.Less(t, c.MaxAge, 0, "消す")
	}
	assert.Equal(t, "/api/v1/auth/refresh", cookieByName(rec, "__Secure-refresh").Path, "作ったときと同じ Path で消す")
}

// ほかのサイトからのログイン・ログアウトは Origin の確認で止まる（CSRF。13 の 4.3）
func TestAuth_OriginChecked(t *testing.T) {
	svc := &fakeAuth{result: okResult()}
	e, _ := newAuthServer(t, svc, true)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout", nil)
	req.Header.Set(middleware.HeaderProxySecret, testProxySecret)
	req.Header.Set(echo.HeaderOrigin, "https://evil.example.com")
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)

	assert.Equal(t, http.StatusForbidden, rec.Code)
	assert.Nil(t, svc.logoutToken)
}
