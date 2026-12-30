package auth

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// メールのリンクのトークンの期限（14 の 4.1・6.3）
const (
	VerifyEmailTokenTTL   = 24 * time.Hour
	ResetPasswordTokenTTL = time.Hour
)

// DefaultForgotPasswordWait は、A-09 の返事までの時間（14 の 6.3、#148）。
// 登録の有無・送信の成否に関係なく、いつもこの時間を待つ。ふつうはこの間にメールを送り終わる。
const DefaultForgotPasswordWait = 5 * time.Second

const (
	// A-09 のメールの処理（探す・作る・送る）にかけてよい時間。返事までの時間を超えた分は、できるところまで続ける
	forgotPasswordTimeout = 15 * time.Second
	// A-09 を同時に扱う数（1 台ごと）。Cloud Run の 1 台の同時リクエスト数（初期値 80）を A-09 だけで埋めないようにする
	forgotPasswordMaxInFlight = 32
)

// VerifyEmail は、確認メールのトークンを確かめて確認済みにし、その人でログインした状態にする（A-07、14 の 4.3）。
// 期限切れ・使用済み・見つからない・目的が違うときは 400 EMAIL_TOKEN_INVALID。
func (s *Service) VerifyEmail(ctx context.Context, rawToken string) (*Result, error) {
	now := s.d.Now().UTC()
	t, err := s.validEmailToken(ctx, rawToken, port.EmailPurposeVerify, now)
	if err != nil {
		return nil, err
	}
	var res *Result
	err = s.d.Tx.WithinTx(ctx, func(ctx context.Context) error {
		if err := s.useEmailToken(ctx, t.ID, now); err != nil {
			return err
		}
		if err := s.d.Users.MarkEmailVerified(ctx, t.UserID, now); err != nil {
			return fmt.Errorf("確認済みにする: %w", err)
		}
		// ログインまで同じトランザクションで行う。途中で失敗したらトークンは未使用のままで、同じリンクでやり直せる
		u, err := s.d.Users.FindByID(ctx, t.UserID)
		if err != nil {
			return fmt.Errorf("ユーザーの読み込み: %w", err)
		}
		if u == nil {
			// 確かめている間に退会した
			return invalidEmailToken()
		}
		session, err := s.startSession(ctx, u.ID, now)
		if err != nil {
			return err
		}
		res = &Result{User: u, Session: session}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return res, nil
}

// ResendVerification は、ログイン中の人の確認メールを送り直す（A-08、14 の 4.4）。
// 確認済みなら何もせず true を返す。同じアドレスへのメールが 1 時間に上限を超えたら 429。
// 送れなかったときも成功として返す（WARN のログだけ。14 の 9.1）。
func (s *Service) ResendVerification(ctx context.Context, userID string) (alreadyVerified bool, err error) {
	u, err := s.d.Users.FindByID(ctx, userID)
	if err != nil {
		return false, fmt.Errorf("ユーザーの読み込み: %w", err)
	}
	if u == nil {
		return false, apperror.Unauthenticated(apperror.CodeUnauthenticated)
	}
	if u.IsVerified() {
		return true, nil
	}
	if err := s.hit(ctx, mailLimitKey(u.Email), s.cfg.Limits.MailPerHour, time.Hour); err != nil {
		return false, err
	}

	raw, err := s.replaceEmailToken(ctx, u.ID, port.EmailPurposeVerify, s.d.Now().UTC())
	if err != nil {
		return false, err
	}
	s.sendMail(ctx, verifyEmailMail(u.Email, s.link("/verify-email", raw)))
	return false, nil
}

// ForgotPassword は、パスワード再設定のメールを送る（A-09、14 の 6.3）。
// どのアドレスが登録されているかを知られないよう、登録が無いとき・回数の上限を超えたとき・送れなかったときも
// エラーにせず、いつも同じ時間（ForgotPasswordWait）待ってから返す。
// メールアドレスの形がおかしいときだけ 400 VALIDATION_ERROR。
func (s *Service) ForgotPassword(ctx context.Context, email, clientIP string) error {
	email = user.NormalizeEmail(email)
	if err := user.ValidateEmail(email); err != nil {
		return err
	}
	// 回数は登録の有無に関係なく数える（13 の 7.1）。数えられない（DB の不調）ときは通さずにエラー（13 の 7.3）。
	// IP を先に数え、超えていたらアドレスのほうは数えない（1 つの IP から、ほかの人の枠をたくさん使わせない）。
	// ここで返すときは待たない：アドレスのことは何も分からず、待たせるとリクエストが積み上がるため
	allowed, err := s.allowMail(ctx, "mail:ip:"+clientIP, s.cfg.Limits.MailIPPerHour)
	if err != nil || !allowed {
		return err
	}

	// 同時に扱う数にも上限を付け、あふれたら送らずにすぐ返す（アドレスを変えた大量の申込みで積み上がらないように）
	select {
	case s.bgSlots <- struct{}{}:
	default:
		s.warn(ctx, "password reset mail skipped: too many in flight")
		return nil
	}
	handedOff := false // 席を空ける役を、下のメールの処理に渡したか
	defer func() {
		if !handedOff {
			<-s.bgSlots
		}
	}()

	wait := time.NewTimer(s.cfg.ForgotPasswordWait)
	defer wait.Stop()
	allowed, err = s.allowMail(ctx, mailLimitKey(email), s.cfg.Limits.MailPerHour)
	if err != nil {
		return err
	}

	replied := make(chan struct{})
	defer close(replied)
	// 申込みの ctx は返事のあとに終わるので切り離し、長く止まらないよう時間の上限を付ける
	bg, cancel := context.WithTimeout(context.WithoutCancel(ctx), forgotPasswordTimeout)
	handedOff = true
	s.bg.Go(func() {
		// 席は、返事とメールの処理の両方が終わったら空ける（登録の有無で、席の空く早さが変わらないように。
		// 送信が返事までの時間を超えたときだけは、その分長く使う）
		defer func() { <-s.bgSlots }()
		defer func() { <-replied }()
		defer cancel()
		if !allowed {
			return
		}
		if err := s.sendResetMail(bg, email); err != nil {
			s.warn(bg, "password reset mail failed", slog.String("error", err.Error()))
		}
		select {
		case <-replied:
			// Cloud Run では返事のあとの処理が止まることがある。たびたび出るなら、待つ時間を見直す
			s.warn(bg, "password reset mail finished after reply")
		default:
		}
	})

	// 相手が接続を切っても待つ（切ったときの席の空く早さで、登録の有無が分からないように）
	<-wait.C
	return nil
}

// allowMail は、メールの回数（1 時間の枠）を数え、上限の中なら true を返す。
func (s *Service) allowMail(ctx context.Context, key string, limit int) (bool, error) {
	res, err := s.d.Limiter.Hit(ctx, key, limit, time.Hour)
	if err != nil {
		return false, err
	}
	return res.Allowed, nil
}

// sendResetMail は A-09 の裏の処理：登録があれば再設定のメール（Google の人には案内）を送る。
func (s *Service) sendResetMail(ctx context.Context, email string) error {
	u, err := s.d.Users.FindByEmail(ctx, email)
	if err != nil {
		return fmt.Errorf("ユーザーの読み込み: %w", err)
	}
	if u == nil {
		return nil
	}
	if !u.HasPassword() {
		// Google の人には、Google でログインする案内を送る（14 の 2.3）
		s.sendMail(ctx, googleLoginMail(u.Email, s.cfg.AppOrigin+"/login"))
		return nil
	}

	raw, err := s.replaceEmailToken(ctx, u.ID, port.EmailPurposeReset, s.d.Now().UTC())
	if err != nil {
		return err
	}
	s.sendMail(ctx, resetPasswordMail(u.Email, s.link("/password/reset", raw)))
	return nil
}

// ResetPassword は、再設定メールのトークンを確かめ、新しいパスワードにする（A-10、14 の 6.3）。
// すべての端末をログアウトし（14 の 3.4）、未確認なら確認済みにして（14 の 4.5）、「変更されました」のメールを送る。
func (s *Service) ResetPassword(ctx context.Context, rawToken, password string) error {
	// 先にパスワードの決まりを確かめる（合わなければトークンは使わずに残す）
	if err := user.ValidatePassword(password); err != nil {
		return err
	}
	now := s.d.Now().UTC()
	t, err := s.validEmailToken(ctx, rawToken, port.EmailPurposeReset, now)
	if err != nil {
		return err
	}
	// bcrypt は重いので、トランザクションの外で計算する
	hash, err := s.d.Hasher.Hash(password)
	if err != nil {
		return fmt.Errorf("パスワードのハッシュ化: %w", err)
	}

	err = s.d.Tx.WithinTx(ctx, func(ctx context.Context) error {
		if err := s.useEmailToken(ctx, t.ID, now); err != nil {
			return err
		}
		if err := s.d.Users.UpdatePasswordHash(ctx, t.UserID, hash); err != nil {
			return fmt.Errorf("パスワードの書き換え: %w", err)
		}
		// 再設定のメールを受け取れた＝そのアドレスの持ち主なので、確認済みにする（14 の 4.5）
		if err := s.d.Users.MarkEmailVerified(ctx, t.UserID, now); err != nil {
			return fmt.Errorf("確認済みにする: %w", err)
		}
		if err := s.d.Tokens.DeleteAllForUser(ctx, t.UserID); err != nil {
			return fmt.Errorf("すべての端末のログアウト: %w", err)
		}
		return nil
	})
	if err != nil {
		return err
	}

	u, err := s.d.Users.FindByID(ctx, t.UserID)
	if err != nil || u == nil {
		// パスワードは変わっているので成功にする（お知らせのメールだけ送れない）
		s.warn(ctx, "password changed mail skipped: user not loaded")
		return nil
	}
	s.sendMail(ctx, passwordChangedMail(u.Email, s.cfg.AppOrigin+"/password/forgot"))
	return nil
}

// validEmailToken は、トークンが使える（見つかる・目的が合う・未使用・期限内）かを確かめる。だめなら EMAIL_TOKEN_INVALID。
func (s *Service) validEmailToken(ctx context.Context, raw, purpose string, now time.Time) (*port.EmailToken, error) {
	if raw == "" {
		return nil, invalidEmailToken()
	}
	t, err := s.d.EmailTokens.FindByHash(ctx, sha256Hex(raw))
	if err != nil {
		return nil, fmt.Errorf("メールのトークンの読み込み: %w", err)
	}
	if t == nil || t.Purpose != purpose || t.UsedAt != nil || !now.Before(t.ExpiresAt) {
		return nil, invalidEmailToken()
	}
	return t, nil
}

// useEmailToken はトークンを使用済みにする。ほぼ同時に使われて先を越されたら EMAIL_TOKEN_INVALID。
func (s *Service) useEmailToken(ctx context.Context, id string, now time.Time) error {
	ok, err := s.d.EmailTokens.MarkUsed(ctx, id, now)
	if err != nil {
		return fmt.Errorf("メールのトークンを使用済みにする: %w", err)
	}
	if !ok {
		return invalidEmailToken()
	}
	return nil
}

// replaceEmailToken は、古い未使用のトークンを消して新しいトークンを作る（03 の 4.5）。トークンそのものを返す。
func (s *Service) replaceEmailToken(ctx context.Context, userID, purpose string, now time.Time) (string, error) {
	var raw string
	err := s.d.Tx.WithinTx(ctx, func(ctx context.Context) error {
		if err := s.d.EmailTokens.DeleteUnused(ctx, userID, purpose); err != nil {
			return fmt.Errorf("古いメールのトークンの削除: %w", err)
		}
		var err error
		raw, err = s.newEmailToken(ctx, userID, purpose, now)
		return err
	})
	return raw, err
}

// newEmailToken は、メールのリンクのトークンを作って保存する（DB にはハッシュだけ）。トークンそのものを返す。
func (s *Service) newEmailToken(ctx context.Context, userID, purpose string, now time.Time) (string, error) {
	raw, err := randomToken()
	if err != nil {
		return "", err
	}
	ttl := VerifyEmailTokenTTL
	if purpose == port.EmailPurposeReset {
		ttl = ResetPasswordTokenTTL
	}
	if err := s.d.EmailTokens.Create(ctx, port.EmailToken{
		ID:        s.d.NewID(),
		UserID:    userID,
		Purpose:   purpose,
		TokenHash: sha256Hex(raw),
		ExpiresAt: now.Add(ttl),
	}); err != nil {
		return "", fmt.Errorf("メールのトークンの保存: %w", err)
	}
	return raw, nil
}

// link は、メールに書くリンク（{APP_ORIGIN}{path}?token=...。14 の 4.3・6.3）。トークンは URL にそのまま使える文字だけ。
func (s *Service) link(path, token string) string {
	return s.cfg.AppOrigin + path + "?token=" + token
}

// Wait は、裏で動かしている処理（A-09 のメール送信）が終わるのを待つ。止めるときとテストで使う。
func (s *Service) Wait() { s.bg.Wait() }

// sendMail はメールを送る。送れなくても呼び出し元の処理は成功にし、WARN のログだけ出す（14 の 9.1）。
// ログには宛先を出さない（13 の 8.1）。
func (s *Service) sendMail(ctx context.Context, m port.Mail) {
	if s.d.Mailer == nil {
		return
	}
	if err := s.d.Mailer.Send(ctx, m); err != nil {
		// SMTP サーバーの返事に宛先が入ることがあるので、伏せてから出す
		s.warn(ctx, "mail send failed", slog.String("subject", m.Subject),
			slog.String("error", strings.ReplaceAll(err.Error(), m.To, "[宛先]")))
	}
}

func (s *Service) warn(ctx context.Context, msg string, attrs ...slog.Attr) {
	if s.d.Logger == nil {
		return
	}
	s.d.Logger.LogAttrs(ctx, slog.LevelWarn, msg, attrs...)
}

// mailLimitKey は、同じアドレスへのメールの回数を数える key（13 の 7.1。アドレスはハッシュにする）。
func mailLimitKey(email string) string { return "mail:email:" + sha256Hex(email) }

func invalidEmailToken() error {
	return apperror.Invalid(user.CodeEmailTokenInvalid, "リンクの期限が切れているか、使用済みです")
}
