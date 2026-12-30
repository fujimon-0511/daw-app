package auth

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// メール確認・パスワード再設定（#61。A-07〜A-10、14 の 4章・6.3・9章）のテスト。

var tokenInLink = regexp.MustCompile(`token=([A-Za-z0-9_-]+)`)

// linkToken は、メールの本文のリンクからトークンを取り出す。
func linkToken(t *testing.T, m port.Mail) string {
	t.Helper()
	got := tokenInLink.FindStringSubmatch(m.Body)
	require.Len(t, got, 2, "本文にトークン付きのリンクがある: %q", m.Body)
	return got[1]
}

// registered は、登録して確認メールのトークンを取り出す。
func registered(t *testing.T, e *env) (*Result, string) {
	t.Helper()
	res, err := e.svc.Register(context.Background(), registerInput())
	require.NoError(t, err)
	require.Equal(t, 1, e.mailer.count())
	return res, linkToken(t, e.mailer.last())
}

const testIP = "203.0.113.5"

func mailKey(email string) string { return "mail:email:" + sha(email) }

// ---- 登録で確認メールを送る（14 の 4.1） ----

func TestRegister_SendsVerificationMail(t *testing.T) {
	e := newEnv(t)

	res, token := registered(t, e)

	m := e.mailer.last()
	assert.Equal(t, "user@example.com", m.To)
	assert.NotEmpty(t, m.Subject)
	assert.Contains(t, m.Body, testAppOrigin+"/verify-email?token="+token)
	assert.Contains(t, m.Body, "24 時間")

	// DB にはハッシュだけを、24 時間の期限で保存する（03 の 4.5）
	row, _ := e.emailTokens.FindByHash(context.Background(), sha(token))
	require.NotNil(t, row)
	assert.Equal(t, res.User.ID, row.UserID)
	assert.Equal(t, port.EmailPurposeVerify, row.Purpose)
	assert.Equal(t, e.clock.Now().Add(24*time.Hour), row.ExpiresAt)
	assert.Nil(t, row.UsedAt)
	assert.GreaterOrEqual(t, len(token), 43, "32 バイトのランダムな値")
}

// メールが送れなくても登録は成功にする（S-08 の再送で送り直せる。14 の 4.1・9.1）
func TestRegister_MailFailureStillSucceeds(t *testing.T) {
	e := newEnv(t)
	e.mailer.err = errors.New("smtp down")

	res, err := e.svc.Register(context.Background(), registerInput())

	require.NoError(t, err)
	assert.NotEmpty(t, res.Session.AccessToken)
	assert.Equal(t, 1, e.emailTokens.count(res.User.ID, port.EmailPurposeVerify), "トークンは作ってある")
}

// ---- A-07 メール確認（14 の 4.3） ----

func TestVerifyEmail_Success(t *testing.T) {
	e := newEnv(t)
	reg, token := registered(t, e)
	e.clock.Advance(time.Hour)

	res, err := e.svc.VerifyEmail(context.Background(), token)

	require.NoError(t, err)
	assert.Equal(t, reg.User.ID, res.User.ID)
	assert.True(t, res.User.IsVerified(), "確認済みにする")
	assert.Equal(t, e.clock.Now(), *res.User.EmailVerifiedAt)
	saved, _ := e.users.FindByID(context.Background(), reg.User.ID)
	assert.True(t, saved.IsVerified())

	// 確認した人でログインした状態にする（新しい家族）
	assert.NotEqual(t, reg.Session.SessionID, res.Session.SessionID)
	assert.Equal(t, 1, e.tokens.familyCount(res.Session.SessionID))

	// トークンは使用済み。2 回目は使えない
	row, _ := e.emailTokens.FindByHash(context.Background(), sha(token))
	require.NotNil(t, row.UsedAt)
	_, err = e.svc.VerifyEmail(context.Background(), token)
	_ = assertAppErr(t, err, apperror.KindInvalid, user.CodeEmailTokenInvalid)
}

// 途中で失敗したら、トークンを使ったことにしない（同じリンクでやり直せる。#134）
func TestVerifyEmail_SessionInSameTx(t *testing.T) {
	e := newEnv(t)
	_, token := registered(t, e)
	calls := e.tx.calls

	_, err := e.svc.VerifyEmail(context.Background(), token)

	require.NoError(t, err)
	assert.Equal(t, calls+1, e.tx.calls)
	assert.True(t, e.emailTokens.markedInTx, "使用済みの印も同じトランザクションで付ける")
	assert.True(t, e.tokens.createdInTx, "ログインのトークンも同じトランザクションで作る")
}

// ログインのトークンが作れなければ、全体をエラーにする（トランザクションが取り消される）
func TestVerifyEmail_SessionFailureIsError(t *testing.T) {
	e := newEnv(t)
	_, token := registered(t, e)
	e.tokens.createErr = errors.New("db down")

	_, err := e.svc.VerifyEmail(context.Background(), token)

	require.ErrorIs(t, err, e.tokens.createErr)
	assert.True(t, e.tokens.createdInTx)
}

func TestVerifyEmail_Expired(t *testing.T) {
	e := newEnv(t)
	reg, token := registered(t, e)
	e.clock.Advance(24*time.Hour + time.Second)

	_, err := e.svc.VerifyEmail(context.Background(), token)

	_ = assertAppErr(t, err, apperror.KindInvalid, user.CodeEmailTokenInvalid)
	saved, _ := e.users.FindByID(context.Background(), reg.User.ID)
	assert.False(t, saved.IsVerified())
}

func TestVerifyEmail_UnknownOrEmpty(t *testing.T) {
	e := newEnv(t)
	for _, token := range []string{"", "no-such-token"} {
		_, err := e.svc.VerifyEmail(context.Background(), token)
		_ = assertAppErr(t, err, apperror.KindInvalid, user.CodeEmailTokenInvalid)
	}
}

// 再設定のトークンでは確認できない（目的を確かめる）
func TestVerifyEmail_WrongPurpose(t *testing.T) {
	e := newEnv(t)
	registered(t, e)
	require.NoError(t, e.svc.ForgotPassword(context.Background(), "user@example.com", testIP))
	e.svc.Wait()
	resetToken := linkToken(t, e.mailer.last())

	_, err := e.svc.VerifyEmail(context.Background(), resetToken)

	_ = assertAppErr(t, err, apperror.KindInvalid, user.CodeEmailTokenInvalid)
}

// ---- A-08 確認メールの再送（14 の 4.4） ----

func TestResendVerification_Success(t *testing.T) {
	e := newEnv(t)
	reg, oldToken := registered(t, e)

	already, err := e.svc.ResendVerification(context.Background(), reg.User.ID)

	require.NoError(t, err)
	assert.False(t, already)
	require.Equal(t, 2, e.mailer.count())
	newToken := linkToken(t, e.mailer.last())
	assert.NotEqual(t, oldToken, newToken)
	assert.Equal(t, "user@example.com", e.mailer.last().To)
	// 古い未使用のトークンは消す（03 の 4.5）
	assert.Equal(t, 1, e.emailTokens.count(reg.User.ID, port.EmailPurposeVerify))
	_, err = e.svc.VerifyEmail(context.Background(), oldToken)
	_ = assertAppErr(t, err, apperror.KindInvalid, user.CodeEmailTokenInvalid)
	_, err = e.svc.VerifyEmail(context.Background(), newToken)
	require.NoError(t, err)
	// 同じアドレスへのメールとして数える（13 の 7.1）
	assert.Contains(t, e.limiter.hits, mailKey("user@example.com"))
}

// 確認済みなら何もせず「確認済み」と返す
func TestResendVerification_AlreadyVerified(t *testing.T) {
	e := newEnv(t)
	reg, token := registered(t, e)
	_, err := e.svc.VerifyEmail(context.Background(), token)
	require.NoError(t, err)

	already, err := e.svc.ResendVerification(context.Background(), reg.User.ID)

	require.NoError(t, err)
	assert.True(t, already)
	assert.Equal(t, 1, e.mailer.count(), "送らない")
}

// 同じアドレスへは 1 時間に 3 通まで。超えたら 429（14 の 4.4）
func TestResendVerification_RateLimited(t *testing.T) {
	e := newEnv(t)
	reg, _ := registered(t, e)
	for range 3 {
		_, err := e.svc.ResendVerification(context.Background(), reg.User.ID)
		require.NoError(t, err)
	}

	_, err := e.svc.ResendVerification(context.Background(), reg.User.ID)

	_ = assertAppErr(t, err, apperror.KindRateLimited, apperror.CodeRateLimited)
	assert.Equal(t, 4, e.mailer.count(), "登録の 1 通＋再送 3 通")
}

// 送れなかったときも成功として返す（WARN のログだけ。14 の 9.1）
func TestResendVerification_MailFailure(t *testing.T) {
	e := newEnv(t)
	reg, _ := registered(t, e)
	e.mailer.err = errors.New("smtp down")

	already, err := e.svc.ResendVerification(context.Background(), reg.User.ID)

	require.NoError(t, err)
	assert.False(t, already)
}

// ---- A-09 パスワード再設定の申込み（14 の 6.3） ----

func TestForgotPassword_PasswordUser(t *testing.T) {
	e := newEnv(t)
	u := seedUser(t, e, nil)

	err := e.svc.ForgotPassword(context.Background(), "  USER@example.com ", testIP)
	e.svc.Wait()

	require.NoError(t, err)
	require.Equal(t, 1, e.mailer.count())
	m := e.mailer.last()
	assert.Equal(t, "user@example.com", m.To)
	token := linkToken(t, m)
	assert.Contains(t, m.Body, testAppOrigin+"/password/reset?token="+token)
	row, _ := e.emailTokens.FindByHash(context.Background(), sha(token))
	require.NotNil(t, row)
	assert.Equal(t, u.ID, row.UserID)
	assert.Equal(t, port.EmailPurposeReset, row.Purpose)
	assert.Equal(t, e.clock.Now().Add(time.Hour), row.ExpiresAt, "期限は 1 時間")
	assert.Equal(t, []string{"mail:ip:" + testIP, mailKey("user@example.com")}, e.limiter.hits)

	// もう一度申し込むと、古い未使用のトークンは消える
	require.NoError(t, e.svc.ForgotPassword(context.Background(), "user@example.com", testIP))
	e.svc.Wait()
	assert.Equal(t, 1, e.emailTokens.count(u.ID, port.EmailPurposeReset))
}

// 登録が無くても同じ（エラーにしない）。メールは送らない
func TestForgotPassword_UnknownEmail(t *testing.T) {
	e := newEnv(t)

	err := e.svc.ForgotPassword(context.Background(), "nobody@example.com", testIP)
	e.svc.Wait()

	require.NoError(t, err)
	assert.Equal(t, 0, e.mailer.count())
	assert.Equal(t, []string{"mail:ip:" + testIP, mailKey("nobody@example.com")}, e.limiter.hits, "無いアドレスも同じように数える")
}

// Google の人には「Google でログインしてください」の案内を送る（トークンは作らない）
func TestForgotPassword_GoogleUser(t *testing.T) {
	e := newEnv(t)
	sub := "google-sub"
	u := seedUser(t, e, func(u *user.User) {
		u.PasswordHash = nil
		u.GoogleSub = &sub
	})

	err := e.svc.ForgotPassword(context.Background(), "user@example.com", testIP)
	e.svc.Wait()

	require.NoError(t, err)
	require.Equal(t, 1, e.mailer.count())
	m := e.mailer.last()
	assert.Contains(t, m.Body, "Google")
	assert.NotContains(t, m.Body, "token=")
	assert.Equal(t, 0, e.emailTokens.count(u.ID, port.EmailPurposeReset))
}

// 上限を超えてもエラーにせず（いつも同じ返事）、送らない（13 の 7.1）
func TestForgotPassword_RateLimitedIsSilent(t *testing.T) {
	e := newEnv(t)
	seedUser(t, e, nil)
	for range 3 {
		require.NoError(t, e.svc.ForgotPassword(context.Background(), "user@example.com", testIP))
		e.svc.Wait()
	}

	err := e.svc.ForgotPassword(context.Background(), "user@example.com", testIP)
	e.svc.Wait()

	require.NoError(t, err)
	assert.Equal(t, 3, e.mailer.count())
}

// 同じ IP からの申込みにも上限を付ける。アドレスを変えて、多くの人へ送らせる使われ方を防ぐ（13 の 7.1、#134）。
// 上限を超えても返事は同じで、アドレスごとの回数（本人の枠）は減らさない
func TestForgotPassword_IPLimitIsSilent(t *testing.T) {
	e := newEnv(t)
	seedUser(t, e, nil)
	for i := range 10 {
		require.NoError(t, e.svc.ForgotPassword(context.Background(), fmt.Sprintf("nobody%d@example.com", i), testIP))
	}

	require.NoError(t, e.svc.ForgotPassword(context.Background(), "user@example.com", testIP))
	e.svc.Wait()
	assert.Equal(t, 0, e.mailer.count())
	assert.Zero(t, e.limiter.counts[mailKey("user@example.com")])

	require.NoError(t, e.svc.ForgotPassword(context.Background(), "user@example.com", "198.51.100.7"), "ほかの IP からは送れる")
	e.svc.Wait()
	assert.Equal(t, 1, e.mailer.count())
}

// 登録の有無で返事の速さが変わらないよう、メールの送信を待たずに返す（14 の 6.3）。
// 返したあとに申込みの ctx が終わっても、メールは送られる
func TestForgotPassword_DoesNotWaitForMail(t *testing.T) {
	e := newEnv(t)
	seedUser(t, e, nil)
	e.mailer.block = make(chan struct{})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)

	go func() { done <- e.svc.ForgotPassword(ctx, "user@example.com", testIP) }()

	select {
	case err := <-done:
		require.NoError(t, err)
	case <-time.After(2 * time.Second):
		close(e.mailer.block)
		t.Fatal("メールの送信が終わるまで返事を待っている")
	}
	cancel()
	close(e.mailer.block)
	e.svc.Wait()
	assert.Equal(t, 1, e.mailer.count())
	assert.Contains(t, e.mailer.last().Body, "/password/reset?token=")
}

// 裏の処理が上限まで動いているときは、送らずに同じ返事をする（積み上がらないように）
func TestForgotPassword_TooManyInFlightIsSilent(t *testing.T) {
	e := newEnv(t)
	seedUser(t, e, nil)
	for range cap(e.svc.bgSlots) {
		e.svc.bgSlots <- struct{}{}
	}

	err := e.svc.ForgotPassword(context.Background(), "user@example.com", testIP)
	e.svc.Wait()

	require.NoError(t, err)
	assert.Equal(t, 0, e.mailer.count())
}

// メールが送れなくてもエラーにしない（どのアドレスが登録されているかを知られないため）
func TestForgotPassword_MailFailureIsSilent(t *testing.T) {
	e := newEnv(t)
	seedUser(t, e, nil)
	e.mailer.err = errors.New("smtp down")

	require.NoError(t, e.svc.ForgotPassword(context.Background(), "user@example.com", testIP))
	e.svc.Wait()
}

func TestForgotPassword_InvalidEmail(t *testing.T) {
	e := newEnv(t)
	for _, email := range []string{"", "not-an-email"} {
		err := e.svc.ForgotPassword(context.Background(), email, testIP)
		e.svc.Wait()
		_ = assertAppErr(t, err, apperror.KindInvalid, apperror.CodeValidation)
	}
	assert.Empty(t, e.limiter.hits)
}

// ---- A-10 新しいパスワードの設定（14 の 6.3・3.4・4.5） ----

func forgotToken(t *testing.T, e *env) string {
	t.Helper()
	require.NoError(t, e.svc.ForgotPassword(context.Background(), "user@example.com", testIP))
	e.svc.Wait()
	return linkToken(t, e.mailer.last())
}

func TestResetPassword_Success(t *testing.T) {
	e := newEnv(t)
	reg, _ := registered(t, e) // 未確認のまま
	_, err := e.svc.Login(context.Background(), LoginInput{Email: "user@example.com", Password: "password1", ClientIP: "203.0.113.5"})
	require.NoError(t, err)
	require.Equal(t, 2, e.tokens.userCount(reg.User.ID), "2 つの端末でログイン中")
	token := forgotToken(t, e)
	e.clock.Advance(30 * time.Minute)

	err = e.svc.ResetPassword(context.Background(), token, "new-password")

	require.NoError(t, err)
	saved, _ := e.users.FindByID(context.Background(), reg.User.ID)
	assert.Equal(t, "hash:new-password", *saved.PasswordHash)
	// 受け取れた＝アドレスの持ち主なので確認済みにする（14 の 4.5）
	assert.True(t, saved.IsVerified())
	// すべての端末をログアウト（14 の 3.4）
	assert.Equal(t, 0, e.tokens.userCount(reg.User.ID))
	// 「パスワードが変更されました」のメール（14 の 9.2）
	m := e.mailer.last()
	assert.Equal(t, "user@example.com", m.To)
	assert.Contains(t, m.Body, "パスワードが変更されました")
	assert.NotContains(t, m.Body, "token=")

	// 新しいパスワードでログインできる。トークンは 2 回使えない
	_, err = e.svc.Login(context.Background(), LoginInput{Email: "user@example.com", Password: "new-password", ClientIP: "203.0.113.6"})
	require.NoError(t, err)
	err = e.svc.ResetPassword(context.Background(), token, "another-password")
	_ = assertAppErr(t, err, apperror.KindInvalid, user.CodeEmailTokenInvalid)
}

// 確認済みの人の確認の日時は変えない
func TestResetPassword_KeepsVerifiedAt(t *testing.T) {
	e := newEnv(t)
	verifiedAt := e.clock.Now().Add(-48 * time.Hour)
	u := seedUser(t, e, func(u *user.User) { u.EmailVerifiedAt = &verifiedAt })
	token := forgotToken(t, e)

	require.NoError(t, e.svc.ResetPassword(context.Background(), token, "new-password"))

	saved, _ := e.users.FindByID(context.Background(), u.ID)
	assert.Equal(t, verifiedAt, *saved.EmailVerifiedAt)
}

func TestResetPassword_Expired(t *testing.T) {
	e := newEnv(t)
	u := seedUser(t, e, nil)
	token := forgotToken(t, e)
	e.clock.Advance(time.Hour + time.Second)

	err := e.svc.ResetPassword(context.Background(), token, "new-password")

	_ = assertAppErr(t, err, apperror.KindInvalid, user.CodeEmailTokenInvalid)
	saved, _ := e.users.FindByID(context.Background(), u.ID)
	assert.Equal(t, "hash:oldpassword", *saved.PasswordHash, "変えない")
}

// 確認メールのトークンでは再設定できない（目的を確かめる）
func TestResetPassword_WrongPurpose(t *testing.T) {
	e := newEnv(t)
	_, verifyToken := registered(t, e)

	err := e.svc.ResetPassword(context.Background(), verifyToken, "new-password")

	_ = assertAppErr(t, err, apperror.KindInvalid, user.CodeEmailTokenInvalid)
}

// パスワードの決まり（14 の 6.1）に合わなければ VALIDATION_ERROR。トークンは使わずに残す
func TestResetPassword_InvalidPassword(t *testing.T) {
	e := newEnv(t)
	seedUser(t, e, nil)
	token := forgotToken(t, e)

	err := e.svc.ResetPassword(context.Background(), token, "short")

	appErr := assertAppErr(t, err, apperror.KindInvalid, apperror.CodeValidation)
	require.Len(t, appErr.Details, 1)
	assert.Equal(t, "password", appErr.Details[0].Field)
	require.NoError(t, e.svc.ResetPassword(context.Background(), token, "new-password"), "トークンはまだ使える")
}
