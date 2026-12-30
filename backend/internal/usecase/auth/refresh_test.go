package auth

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
)

func login(t *testing.T, e *env) *Result {
	t.Helper()
	res, err := e.svc.Login(context.Background(), LoginInput{Email: "user@example.com", Password: "oldpassword", ClientIP: "203.0.113.5"})
	require.NoError(t, err)
	return res
}

// ---- 更新（A-03、14 の 3.3） ----

// まだ使っていない更新用トークンなら、使用済みにして、同じ家族で新しいトークンを出す
func TestRefresh_Rotates(t *testing.T) {
	e := newEnv(t)
	u := seedUser(t, e, nil)
	first := login(t, e)
	e.clock.Advance(20 * time.Minute)

	res, err := e.svc.Refresh(context.Background(), first.Session.RefreshToken)

	require.NoError(t, err)
	require.True(t, res.Refreshed)
	s := res.Session
	assert.NotEqual(t, first.Session.RefreshToken, s.RefreshToken, "取り替える")
	assert.Equal(t, first.Session.SessionID, s.SessionID, "同じ家族")
	assert.True(t, strings.HasPrefix(s.AccessToken, "jwt:"+u.ID+":"+s.SessionID+":"))
	assert.Equal(t, e.clock.Now().Add(RefreshTokenTTL), s.RefreshExpiresAt, "最後に使ってから 30 日")

	old, _ := e.tokens.FindByHash(context.Background(), sha(first.Session.RefreshToken))
	require.NotNil(t, old.UsedAt)
	assert.Equal(t, 2, e.tokens.familyCount(s.SessionID))
}

// 使用済みにすることと新しいトークンの保存は、1 つのトランザクションで行う
// （保存に失敗したときに、古いトークンだけ使用済みになってログアウトされないように）
func TestRefresh_MarkAndIssueInOneTx(t *testing.T) {
	e := newEnv(t)
	seedUser(t, e, nil)
	first := login(t, e)

	_, err := e.svc.Refresh(context.Background(), first.Session.RefreshToken)

	require.NoError(t, err)
	assert.True(t, e.tokens.markedInTx, "使用済みにするのはトランザクションの中")
	assert.True(t, e.tokens.createdInTx, "新しいトークンの保存もトランザクションの中")
}

// 使ってから 10 秒以内の再利用は、2 つのタブがほぼ同時に更新しただけとみなす（新しいトークンは出さない）
func TestRefresh_GracePeriod(t *testing.T) {
	e := newEnv(t)
	seedUser(t, e, nil)
	first := login(t, e)
	_, err := e.svc.Refresh(context.Background(), first.Session.RefreshToken)
	require.NoError(t, err)

	e.clock.Advance(10 * time.Second)
	res, err := e.svc.Refresh(context.Background(), first.Session.RefreshToken)

	require.NoError(t, err)
	assert.False(t, res.Refreshed)
	assert.Empty(t, res.Session.RefreshToken, "盗まれていても、新しいトークンは渡らない")
	assert.Equal(t, 2, e.tokens.familyCount(first.Session.SessionID), "家族は消さない")
}

// 10 秒より後の再利用は盗まれた疑い。家族をすべて消す
func TestRefresh_ReuseRevokesFamily(t *testing.T) {
	e := newEnv(t)
	seedUser(t, e, nil)
	first := login(t, e)
	other := login(t, e) // ほかの端末
	second, err := e.svc.Refresh(context.Background(), first.Session.RefreshToken)
	require.NoError(t, err)

	e.clock.Advance(11 * time.Second)
	_, err = e.svc.Refresh(context.Background(), first.Session.RefreshToken)

	_ = assertAppErr(t, err, apperror.KindUnauthenticated, user.CodeRefreshInvalid)
	assert.Equal(t, 0, e.tokens.familyCount(first.Session.SessionID))
	assert.Equal(t, 1, e.tokens.familyCount(other.Session.SessionID), "ほかの端末はそのまま")
	// 取り替えた後の新しいトークンも、もう使えない
	_, err = e.svc.Refresh(context.Background(), second.Session.RefreshToken)
	_ = assertAppErr(t, err, apperror.KindUnauthenticated, user.CodeRefreshInvalid)
}

func TestRefresh_Invalid(t *testing.T) {
	e := newEnv(t)
	seedUser(t, e, nil)
	first := login(t, e)

	for name, token := range map[string]string{"空": "", "見つからない": "unknown-token"} {
		_, err := e.svc.Refresh(context.Background(), token)
		_ = assertAppErr(t, err, apperror.KindUnauthenticated, user.CodeRefreshInvalid)
		_ = name
	}

	// 期限（30 日）切れ
	e.clock.Advance(RefreshTokenTTL)
	_, err := e.svc.Refresh(context.Background(), first.Session.RefreshToken)
	_ = assertAppErr(t, err, apperror.KindUnauthenticated, user.CodeRefreshInvalid)
}

// ---- 自分の情報（A-12・A-13） ----

func TestGetMe(t *testing.T) {
	e := newEnv(t)
	version := termsVersion
	verified := e.clock.Now()
	u := seedUser(t, e, func(u *user.User) {
		u.TermsVersion = &version
		u.TermsAgreedAt = &verified
		u.EmailVerifiedAt = &verified
		u.Email = "admin@example.com"
	})
	e.svc.cfg.AdminEmails = []string{"admin@example.com"}

	me, err := e.svc.GetMe(context.Background(), u.ID)

	require.NoError(t, err)
	assert.Equal(t, u.ID, me.User.ID)
	assert.True(t, me.TermsAgreed)
	assert.Equal(t, termsVersion, me.CurrentTermsVersion)
	assert.True(t, me.IsAdmin)
}

// 管理者は「メール確認済み かつ ADMIN_EMAILS に入っている人」（14 の 8.3）
func TestGetMe_AdminNeedsVerifiedEmail(t *testing.T) {
	e := newEnv(t)
	u := seedUser(t, e, func(u *user.User) { u.Email = "admin@example.com" })
	e.svc.cfg.AdminEmails = []string{"admin@example.com"}

	me, err := e.svc.GetMe(context.Background(), u.ID)

	require.NoError(t, err)
	assert.False(t, me.IsAdmin, "確認していないアドレスでは管理者にならない")
	assert.False(t, me.TermsAgreed)
}

// 退会などでユーザーがもういなければ 401 UNAUTHENTICATED
func TestGetMe_UserGone(t *testing.T) {
	e := newEnv(t)

	_, err := e.svc.GetMe(context.Background(), "0193f6a2-0000-7000-8000-0000000000ff")

	_ = assertAppErr(t, err, apperror.KindUnauthenticated, apperror.CodeUnauthenticated)
}

func TestUpdateDisplayName(t *testing.T) {
	e := newEnv(t)
	version := termsVersion
	u := seedUser(t, e, func(u *user.User) { u.TermsVersion = &version; now := e.clock.Now(); u.TermsAgreedAt = &now })

	me, err := e.svc.UpdateDisplayName(context.Background(), u.ID, "  新しい名前 ")

	require.NoError(t, err)
	assert.Equal(t, "新しい名前", me.User.DisplayName)
	saved, _ := e.users.FindByID(context.Background(), u.ID)
	assert.Equal(t, "新しい名前", saved.DisplayName)

	_, err = e.svc.UpdateDisplayName(context.Background(), u.ID, strings.Repeat("あ", 31))
	_ = assertAppErr(t, err, apperror.KindInvalid, apperror.CodeValidation)
}

// 規約の今の版に同意していなければ 403 TERMS_NOT_AGREED（14 の 8.1）
func TestUpdateDisplayName_TermsNotAgreed(t *testing.T) {
	e := newEnv(t)
	u := seedUser(t, e, nil)

	_, err := e.svc.UpdateDisplayName(context.Background(), u.ID, "新しい名前")

	_ = assertAppErr(t, err, apperror.KindForbidden, user.CodeTermsNotAgreed)
}

// A-15：規約の今の版に同意すると、版と日時を記録し、同意済みの自分の情報を返す（14 の 2.2）
func TestAgreeToTerms(t *testing.T) {
	e := newEnv(t)
	old := "0.9"
	u := seedUser(t, e, func(u *user.User) { u.TermsVersion = &old })

	me, err := e.svc.AgreeToTerms(context.Background(), u.ID, termsVersion, nil)

	require.NoError(t, err)
	assert.True(t, me.TermsAgreed)
	saved, _ := e.users.FindByID(context.Background(), u.ID)
	require.NotNil(t, saved.TermsVersion)
	assert.Equal(t, termsVersion, *saved.TermsVersion)
	require.NotNil(t, saved.TermsAgreedAt)
	assert.True(t, saved.TermsAgreedAt.Equal(e.clock.Now().UTC()))
}

// 今の版と違う版への同意は 400 TERMS_VERSION_MISMATCH（画面が古いまま送ったとき）
func TestAgreeToTerms_VersionMismatch(t *testing.T) {
	e := newEnv(t)
	u := seedUser(t, e, nil)

	_, err := e.svc.AgreeToTerms(context.Background(), u.ID, "0.9", nil)

	_ = assertAppErr(t, err, apperror.KindInvalid, user.CodeTermsVersionMismatch)
	saved, _ := e.users.FindByID(context.Background(), u.ID)
	assert.False(t, saved.AgreedTo(termsVersion))
}

// ユーザーがもういなければ 401
func TestAgreeToTerms_UserGone(t *testing.T) {
	e := newEnv(t)

	_, err := e.svc.AgreeToTerms(context.Background(), "0193f6a2-0000-7000-8000-00000000dead", termsVersion, nil)

	_ = assertAppErr(t, err, apperror.KindUnauthenticated, apperror.CodeUnauthenticated)
}
