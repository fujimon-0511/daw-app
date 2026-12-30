package auth

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

const termsVersion = "1.0"

type env struct {
	svc     *Service
	users   *fakeUsers
	tokens  *fakeTokens
	tx      *fakeTx
	hasher  *fakeHasher
	limiter *fakeLimiter
	clock   *fakeClock
	// メール確認・再設定（#61）
	emailTokens *fakeEmailTokens
	mailer      *fakeMailer
}

// testAppOrigin は、メールのリンクの頭（APP_ORIGIN）。
const testAppOrigin = "http://localhost:3000"

func newEnv(t *testing.T) *env {
	t.Helper()
	e := &env{
		users:       newFakeUsers(),
		tokens:      newFakeTokens(),
		tx:          &fakeTx{},
		hasher:      &fakeHasher{},
		limiter:     newFakeLimiter(),
		clock:       &fakeClock{t: time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)},
		emailTokens: newFakeEmailTokens(),
		mailer:      &fakeMailer{},
	}
	seq := 0
	e.svc = NewService(Deps{
		Users:       e.users,
		Tokens:      e.tokens,
		EmailTokens: e.emailTokens,
		Mailer:      e.mailer,
		Tx:          e.tx,
		Hasher:      e.hasher,
		Issuer:      fakeIssuer{},
		Limiter:     e.limiter,
		Now:         e.clock.Now,
		NewID: func() string {
			seq++
			return fmt.Sprintf("0193f6a2-0000-7000-8000-%012d", seq)
		},
	}, Config{
		TermsVersion: termsVersion,
		AppOrigin:    testAppOrigin,
		// テストを速くするため短くする（待つ時間そのもののテストは email_wait_test.go）
		ForgotPasswordWait: time.Millisecond,
		Limits:             Limits{LoginIPPerMin: 10, LoginEmailPer15Min: 5, RegisterIPPerHour: 5, MailPerHour: 3, MailIPPerHour: 10, ReauthPer15Min: 5},
	})
	return e
}

func registerInput() RegisterInput {
	return RegisterInput{
		Email:        "  User@Example.com ",
		Password:     "password1",
		DisplayName:  " テスト ",
		TermsVersion: termsVersion,
		ClientIP:     "203.0.113.5",
	}
}

func sha(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func assertAppErr(t *testing.T, err error, kind apperror.Kind, code string) *apperror.Error {
	t.Helper()
	appErr, ok := apperror.As(err)
	require.True(t, ok, "apperror で返す: %v", err)
	assert.Equal(t, kind, appErr.Kind)
	assert.Equal(t, code, appErr.Code)
	return appErr
}

// ---- 登録（A-01、14 の 4.1） ----

func TestRegister_Success(t *testing.T) {
	e := newEnv(t)

	res, err := e.svc.Register(context.Background(), registerInput())

	require.NoError(t, err)
	u := res.User
	assert.Equal(t, "user@example.com", u.Email, "前後の空白を取り、小文字にそろえる")
	assert.Equal(t, "テスト", u.DisplayName)
	assert.False(t, u.IsVerified(), "登録したばかりはメール未確認")
	assert.True(t, u.AgreedTo(termsVersion))
	require.NotNil(t, u.TermsAgreedAt)
	assert.Equal(t, e.clock.Now(), *u.TermsAgreedAt)

	// パスワードはそのまま保存しない（N-01）
	saved, _ := e.users.FindByID(context.Background(), u.ID)
	require.NotNil(t, saved.PasswordHash)
	assert.NotEqual(t, "password1", *saved.PasswordHash)
	assert.Equal(t, "hash:password1", *saved.PasswordHash)

	// そのままログインした状態にする（アクセストークンと更新用トークン）
	assert.True(t, strings.HasPrefix(res.Session.AccessToken, "jwt:"+u.ID+":"))
	assert.GreaterOrEqual(t, len(res.Session.RefreshToken), 43, "32 バイトのランダムな値")
	assert.Equal(t, e.clock.Now().Add(30*24*time.Hour), res.Session.RefreshExpiresAt)

	// 更新用トークンは SHA-256 のハッシュだけを保存する（03 の 4.4）
	row, _ := e.tokens.FindByHash(context.Background(), sha(res.Session.RefreshToken))
	require.NotNil(t, row)
	assert.Equal(t, u.ID, row.UserID)
	assert.Equal(t, res.Session.SessionID, row.FamilyID)
	assert.Nil(t, row.UsedAt)

	// 回数を数える（13 の 7.1）
	assert.Equal(t, []string{"register:ip:203.0.113.5"}, e.limiter.hits)
}

func TestRegister_Validation(t *testing.T) {
	e := newEnv(t)
	in := registerInput()
	in.Password = "short"

	_, err := e.svc.Register(context.Background(), in)

	_ = assertAppErr(t, err, apperror.KindInvalid, apperror.CodeValidation)
}

// 規約の版が今の版と違えば 400 TERMS_VERSION_MISMATCH（11 の A-01）
func TestRegister_TermsVersionMismatch(t *testing.T) {
	e := newEnv(t)
	in := registerInput()
	in.TermsVersion = "0.9"

	_, err := e.svc.Register(context.Background(), in)

	_ = assertAppErr(t, err, apperror.KindInvalid, user.CodeTermsVersionMismatch)
}

// 同じ IP から 1 時間に 5 回まで。超えたら 429（13 の 7.1）
func TestRegister_RateLimited(t *testing.T) {
	e := newEnv(t)
	for i := range 5 {
		in := registerInput()
		in.Email = fmt.Sprintf("user%d@example.com", i)
		_, err := e.svc.Register(context.Background(), in)
		require.NoError(t, err)
	}

	in := registerInput()
	in.Email = "user9@example.com"
	_, err := e.svc.Register(context.Background(), in)

	appErr := assertAppErr(t, err, apperror.KindRateLimited, apperror.CodeRateLimited)
	assert.Equal(t, time.Hour, appErr.RetryAfter)
	got, _ := e.users.FindByEmail(context.Background(), "user9@example.com")
	assert.Nil(t, got, "作らない")
}

// 数える DB が使えなければ、通さずにエラー（守りを外さない）
func TestRegister_LimiterError(t *testing.T) {
	e := newEnv(t)
	e.limiter.err = errors.New("db down")

	_, err := e.svc.Register(context.Background(), registerInput())

	require.Error(t, err)
	_, isApp := apperror.As(err)
	assert.False(t, isApp, "500 になる（中身はログにだけ）")
}

func seedUser(t *testing.T, e *env, mutate func(u *user.User)) *user.User {
	t.Helper()
	hash := "hash:oldpassword"
	u := &user.User{
		ID:          "0193f6a2-0000-7000-8000-0000000000aa",
		Email:       "user@example.com",
		DisplayName: "前の人",
		CreatedAt:   e.clock.Now().Add(-time.Hour),
	}
	u.PasswordHash = &hash
	if mutate != nil {
		mutate(u)
	}
	require.NoError(t, e.users.Create(context.Background(), u))
	return u
}

// 登録済みのアドレス（2.3）
func TestRegister_EmailTaken(t *testing.T) {
	e := newEnv(t)
	seedUser(t, e, nil)

	_, err := e.svc.Register(context.Background(), registerInput())

	_ = assertAppErr(t, err, apperror.KindConflict, user.CodeEmailTaken)
}

// Google で登録済みのアドレスは「Google でログインしてください」（2.3）
func TestRegister_EmailUsesGoogle(t *testing.T) {
	e := newEnv(t)
	sub := "google-sub-1"
	seedUser(t, e, func(u *user.User) {
		u.PasswordHash = nil
		u.GoogleSub = &sub
		u.CreatedAt = e.clock.Now().Add(-48 * time.Hour)
	})

	_, err := e.svc.Register(context.Background(), registerInput())

	_ = assertAppErr(t, err, apperror.KindConflict, user.CodeEmailUsesGoogle)
}

// 確認されないまま 24 時間たったアカウント（14 の 4.5）
func TestRegister_StaleUnverified(t *testing.T) {
	t.Run("曲が 0 曲なら作り直す", func(t *testing.T) {
		e := newEnv(t)
		old := seedUser(t, e, func(u *user.User) { u.CreatedAt = e.clock.Now().Add(-25 * time.Hour) })

		res, err := e.svc.Register(context.Background(), registerInput())

		require.NoError(t, err)
		assert.NotEqual(t, old.ID, res.User.ID)
		gone, _ := e.users.FindByID(context.Background(), old.ID)
		assert.Nil(t, gone, "古いアカウントは消える")
		assert.Equal(t, []string{"user@example.com"}, e.users.locked, "古い行をロックしてから数える")
	})
	t.Run("曲が 1 曲以上なら作り直さない", func(t *testing.T) {
		e := newEnv(t)
		old := seedUser(t, e, func(u *user.User) { u.CreatedAt = e.clock.Now().Add(-25 * time.Hour) })
		e.users.songs[old.ID] = 1

		_, err := e.svc.Register(context.Background(), registerInput())

		_ = assertAppErr(t, err, apperror.KindConflict, user.CodeEmailTaken)
		kept, _ := e.users.FindByID(context.Background(), old.ID)
		assert.NotNil(t, kept, "曲を消さない")
	})
	t.Run("24 時間たっていなければ作り直さない", func(t *testing.T) {
		e := newEnv(t)
		seedUser(t, e, func(u *user.User) { u.CreatedAt = e.clock.Now().Add(-23 * time.Hour) })

		_, err := e.svc.Register(context.Background(), registerInput())

		_ = assertAppErr(t, err, apperror.KindConflict, user.CodeEmailTaken)
	})
}

// ほぼ同時に同じアドレスで登録された（一意の制約に引っかかった）ときも 409 EMAIL_TAKEN
func TestRegister_RaceDuplicate(t *testing.T) {
	e := newEnv(t)
	e.users.createErr = port.ErrDuplicate

	_, err := e.svc.Register(context.Background(), registerInput())

	_ = assertAppErr(t, err, apperror.KindConflict, user.CodeEmailTaken)
}

// ---- ログイン（A-02、14 の 6.1） ----

func TestLogin_Success(t *testing.T) {
	e := newEnv(t)
	u := seedUser(t, e, nil)
	// 期限切れの古い更新用トークンは、ログインのついでに消す（03 の 4.4）
	require.NoError(t, e.tokens.Create(context.Background(), portToken(u.ID, "old-family", "old", e.clock.Now().Add(-time.Second))))

	res, err := e.svc.Login(context.Background(), LoginInput{Email: " USER@example.com", Password: "oldpassword", ClientIP: "203.0.113.5"})

	require.NoError(t, err)
	assert.Equal(t, u.ID, res.User.ID)
	assert.NotEmpty(t, res.Session.AccessToken)
	assert.Equal(t, 1, e.tokens.familyCount(res.Session.SessionID))
	assert.Equal(t, 0, e.tokens.familyCount("old-family"))
	assert.Equal(t, []string{"login:ip:203.0.113.5", "login:email:" + sha("user@example.com")}, e.limiter.hits,
		"IP とメールアドレス（そのままではなくハッシュ）で数える")
}

// 期限切れのトークンを消すのに失敗しても、ログインはできる
func TestLogin_DeleteExpiredFails(t *testing.T) {
	e := newEnv(t)
	seedUser(t, e, nil)
	e.tokens.deleteExpiredErr = errors.New("db hiccup")

	res, err := e.svc.Login(context.Background(), LoginInput{Email: "user@example.com", Password: "oldpassword", ClientIP: "203.0.113.5"})

	require.NoError(t, err)
	assert.NotEmpty(t, res.Session.AccessToken)
}

// どちらが違っても同じ INVALID_CREDENTIALS。アカウントが無いときもダミーで同じ計算をする（14 の 6.1）
func TestLogin_InvalidCredentials(t *testing.T) {
	sub := "google-sub-1"
	tests := []struct {
		name      string
		seed      func(u *user.User)
		email     string
		password  string
		wantDummy int
	}{
		{"パスワードが違う", nil, "user@example.com", "wrong-password", 0},
		{"アカウントが無い", nil, "nobody@example.com", "oldpassword", 1},
		{"Google の人", func(u *user.User) { u.PasswordHash = nil; u.GoogleSub = &sub }, "user@example.com", "oldpassword", 1},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			e := newEnv(t)
			seedUser(t, e, tt.seed)

			res, err := e.svc.Login(context.Background(), LoginInput{Email: tt.email, Password: tt.password, ClientIP: "203.0.113.5"})

			assert.Nil(t, res)
			_ = assertAppErr(t, err, apperror.KindUnauthenticated, user.CodeInvalidCredentials)
			assert.Equal(t, tt.wantDummy, e.hasher.dummyCalls)
		})
	}
}

// 同じメールアドレスへのログインは 15 分に 5 回まで（成功・失敗に関係なく数える。13 の 7.1）
func TestLogin_RateLimited(t *testing.T) {
	e := newEnv(t)
	seedUser(t, e, nil)
	for range 5 {
		_, _ = e.svc.Login(context.Background(), LoginInput{Email: "user@example.com", Password: "wrong", ClientIP: "203.0.113.5"})
	}

	// 正しいパスワードでも止める（総当たりで当たっても入れない）
	_, err := e.svc.Login(context.Background(), LoginInput{Email: "user@example.com", Password: "oldpassword", ClientIP: "198.51.100.1"})

	appErr := assertAppErr(t, err, apperror.KindRateLimited, apperror.CodeRateLimited)
	assert.Equal(t, 15*time.Minute, appErr.RetryAfter)
}

// ---- ログアウト（A-04、14 の 3.4） ----

func TestLogout(t *testing.T) {
	e := newEnv(t)
	seedUser(t, e, nil)
	res, err := e.svc.Login(context.Background(), LoginInput{Email: "user@example.com", Password: "oldpassword", ClientIP: "203.0.113.5"})
	require.NoError(t, err)
	other, err := e.svc.Login(context.Background(), LoginInput{Email: "user@example.com", Password: "oldpassword", ClientIP: "203.0.113.5"})
	require.NoError(t, err)

	// アクセストークンの期限（15 分）が切れていても、署名が正しければその端末の家族を消す
	e.clock.Advance(time.Hour)
	require.NoError(t, e.svc.Logout(context.Background(), res.Session.AccessToken))

	assert.Equal(t, 0, e.tokens.familyCount(res.Session.SessionID))
	assert.Equal(t, 1, e.tokens.familyCount(other.Session.SessionID), "ほかの端末はそのまま")
}

// ログインしていない・おかしなトークンでも、ログアウトはエラーにしない（Cookie を消すだけ）
func TestLogout_NoOrBadToken(t *testing.T) {
	e := newEnv(t)
	assert.NoError(t, e.svc.Logout(context.Background(), ""))
	assert.NoError(t, e.svc.Logout(context.Background(), "garbage"))
}
