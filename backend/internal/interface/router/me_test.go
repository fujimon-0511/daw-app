package router

import (
	"context"
	"encoding/json"
	"errors"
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
	authinfra "github.com/fujimon-0511/daw-app/backend/internal/infrastructure/auth"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/httperr"
	"github.com/fujimon-0511/daw-app/backend/internal/interface/middleware"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/auth"
)

var testJWT = authinfra.NewJWT([]byte("router-test-jwt-key-0123456789abcdef"), 15*time.Minute)

func (f *fakeAuth) Refresh(_ context.Context, token string) (*auth.RefreshResult, error) {
	f.refreshToken = token
	if f.err != nil {
		return nil, f.err
	}
	return f.refreshResult, nil
}

func (f *fakeAuth) GetMe(_ context.Context, userID string) (*auth.Me, error) {
	f.meUserID = userID
	if f.err != nil {
		return nil, f.err
	}
	return testMe(), nil
}

func (f *fakeAuth) UpdateDisplayName(_ context.Context, userID, name string) (*auth.Me, error) {
	f.meUserID = userID
	f.newName = name
	if f.err != nil {
		return nil, f.err
	}
	return testMe(), nil
}

func testMe() *auth.Me {
	return &auth.Me{
		User:                &user.User{ID: "0193f6a2-0000-7000-8000-000000000001", Email: "user@example.com", DisplayName: "テスト"},
		TermsAgreed:         true,
		TermsAgreedBefore:   true,
		CurrentTermsVersion: "1.0",
	}
}

func request(e *echo.Echo, method, path, body string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	var req *http.Request
	if body == "" {
		req = httptest.NewRequest(method, path, nil)
	} else {
		req = httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	}
	req.Header.Set(middleware.HeaderProxySecret, testProxySecret)
	req.Header.Set(echo.HeaderOrigin, testAppOrigin)
	for _, c := range cookies {
		req.AddCookie(c)
	}
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

func accessCookie(t *testing.T, now time.Time) *http.Cookie {
	t.Helper()
	token, err := testJWT.Issue("0193f6a2-0000-7000-8000-000000000001", "family", now)
	require.NoError(t, err)
	return &http.Cookie{Name: "__Host-access", Value: token}
}

func errorCode(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	var body httperr.Body
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body), rec.Body.String())
	return body.Error.Code
}

// A-12：ログイン中なら自分の情報（11 の 3.2 の項目）を返す
func TestGetMe(t *testing.T) {
	svc := &fakeAuth{}
	e, logs := newAuthServer(t, svc, true)

	rec := request(e, http.MethodGet, "/api/v1/me", "", accessCookie(t, time.Now()))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.JSONEq(t, `{"id":"0193f6a2-0000-7000-8000-000000000001","email":"user@example.com","displayName":"テスト",
		"loginMethod":"google","emailVerified":false,"termsAgreed":true,"termsAgreedBefore":true,"currentTermsVersion":"1.0","isAdmin":false,"reauthValidUntil":null}`,
		rec.Body.String())
	assert.Equal(t, "0193f6a2-0000-7000-8000-000000000001", svc.meUserID)
	// アクセスログにユーザーID が入る（13 の 8.1）
	assert.Contains(t, logs.String(), `"user_id":"0193f6a2-0000-7000-8000-000000000001"`)
}

// ログインしていない・アクセストークンの期限切れは 401 UNAUTHENTICATED（画面は自動で更新してやり直す）
func TestGetMe_Unauthenticated(t *testing.T) {
	e, _ := newAuthServer(t, &fakeAuth{}, true)

	rec := request(e, http.MethodGet, "/api/v1/me", "")
	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.Equal(t, apperror.CodeUnauthenticated, errorCode(t, rec))

	rec = request(e, http.MethodGet, "/api/v1/me", "", accessCookie(t, time.Now().Add(-16*time.Minute)))
	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.Equal(t, apperror.CodeUnauthenticated, errorCode(t, rec))
}

// A-13：表示名を変える
func TestUpdateMe(t *testing.T) {
	svc := &fakeAuth{}
	e, _ := newAuthServer(t, svc, true)

	rec := request(e, http.MethodPatch, "/api/v1/me", `{"displayName":"新しい名前"}`, accessCookie(t, time.Now()))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, "新しい名前", svc.newName)
}

// A-03：更新できたら Cookie を 2 つとも新しくする
func TestRefresh_SetsCookies(t *testing.T) {
	svc := &fakeAuth{refreshResult: &auth.RefreshResult{Refreshed: true, Session: okResult().Session}}
	e, _ := newAuthServer(t, svc, true)

	rec := request(e, http.MethodPost, "/api/v1/auth/refresh", "", &http.Cookie{Name: "__Secure-refresh", Value: "old-refresh"})

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.JSONEq(t, `{"refreshed":true}`, rec.Body.String())
	assert.Equal(t, "old-refresh", svc.refreshToken)
	assert.Equal(t, "access-token-value", cookieByName(rec, "__Host-access").Value)
	assert.Equal(t, "refresh-token-value", cookieByName(rec, "__Secure-refresh").Value)
}

// ほかのタブが少し前に更新済みなら、Cookie は変えずに refreshed=false
func TestRefresh_AlreadyRefreshed(t *testing.T) {
	svc := &fakeAuth{refreshResult: &auth.RefreshResult{Refreshed: false}}
	e, _ := newAuthServer(t, svc, true)

	rec := request(e, http.MethodPost, "/api/v1/auth/refresh", "", &http.Cookie{Name: "__Secure-refresh", Value: "old-refresh"})

	require.Equal(t, http.StatusOK, rec.Code)
	assert.JSONEq(t, `{"refreshed":false}`, rec.Body.String())
	assert.Empty(t, rec.Result().Cookies())
}

// 更新できなければ 401 REFRESH_INVALID と、Cookie を消す
func TestRefresh_Invalid(t *testing.T) {
	svc := &fakeAuth{err: apperror.Unauthenticated(user.CodeRefreshInvalid)}
	e, _ := newAuthServer(t, svc, true)

	rec := request(e, http.MethodPost, "/api/v1/auth/refresh", "")

	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.Equal(t, user.CodeRefreshInvalid, errorCode(t, rec))
	c := cookieByName(rec, "__Host-access")
	require.NotNil(t, c)
	assert.Less(t, c.MaxAge, 0)
	require.NotNil(t, cookieByName(rec, "__Secure-refresh"))
}

// サーバーの不調（500）では Cookie を消さない（一時的な不調でログアウトさせない）
func TestRefresh_ServerErrorKeepsCookies(t *testing.T) {
	svc := &fakeAuth{err: errors.New("db down")}
	e, _ := newAuthServer(t, svc, true)

	rec := request(e, http.MethodPost, "/api/v1/auth/refresh", "", &http.Cookie{Name: "__Secure-refresh", Value: "old-refresh"})

	assert.Equal(t, http.StatusInternalServerError, rec.Code)
	assert.Empty(t, rec.Result().Cookies())
}

func (f *fakeAuth) AgreeToTerms(_ context.Context, userID, version string, displayName *string) (*auth.Me, error) {
	f.agreedName = displayName
	f.meUserID = userID
	f.agreedVersion = version
	if f.err != nil {
		return nil, f.err
	}
	return testMe(), nil
}

// A-15：規約の今の版に同意する。ログインが要る
func TestAgreeToTerms(t *testing.T) {
	svc := &fakeAuth{}
	e, _ := newAuthServer(t, svc, true)

	rec := request(e, http.MethodPost, "/api/v1/me/terms-agreement", `{"termsVersion":"1.0"}`, accessCookie(t, time.Now()))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, "1.0", svc.agreedVersion)
	assert.Equal(t, "0193f6a2-0000-7000-8000-000000000001", svc.meUserID)
	var me map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &me))
	assert.Equal(t, true, me["termsAgreed"])

	rec = request(e, http.MethodPost, "/api/v1/me/terms-agreement", `{"termsVersion":"1.0"}`)
	assert.Equal(t, http.StatusUnauthorized, rec.Code)

	// 版が無い・違うときの 400 は usecase で返す（TestAgreeToTerms_VersionMismatch）
}
