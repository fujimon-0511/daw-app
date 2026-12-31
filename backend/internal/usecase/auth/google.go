package auth

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// GoogleStateTTL は、Google の画面へ出てから戻ってくるまでの期限（14 の 3.2・5.2）。
const GoogleStateTTL = 10 * time.Minute

// 行き帰りの目的（14 の 5.2）
const (
	googlePurposeLogin  = "login"  // ログイン・登録
	googlePurposeReauth = "reauth" // 退会の前の本人確認のやり直し（14 の 7章）
)

// googleState は __Host-oauth の中身（14 の 5.2）。
type googleState struct {
	State     string `json:"state"`
	Nonce     string `json:"nonce"`
	Verifier  string `json:"verifier"` // PKCE
	Purpose   string `json:"purpose"`
	Next      string `json:"next"`
	ExpiresAt int64  `json:"exp"`
	UserID    string `json:"sub,omitempty"` // reauth のとき、確かめたい人
}

// GoogleStart は A-05 の結果。
type GoogleStart struct {
	RedirectURL string // Google の画面
	StateCookie string // __Host-oauth に入れる値（署名付き）
}

// StartGoogle は Google の画面へ出る準備をする（A-05、14 の 5.1）。
func (s *Service) StartGoogle(ctx context.Context, next string) (*GoogleStart, error) {
	return s.startGoogle(ctx, googleState{Purpose: googlePurposeLogin, Next: SafeNext(next)})
}

// StartGoogleReauth は、本人確認のやり直しのために Google の画面へ出る準備をする（A-05 の purpose=reauth、14 の 7章）。
func (s *Service) StartGoogleReauth(ctx context.Context, userID string) (*GoogleStart, error) {
	if userID == "" {
		return nil, apperror.Unauthenticated(apperror.CodeUnauthenticated)
	}
	return s.startGoogle(ctx, googleState{Purpose: googlePurposeReauth, UserID: userID})
}

func (s *Service) startGoogle(ctx context.Context, st googleState) (*GoogleStart, error) {
	failed := apperror.Invalid(user.CodeGoogleAuthFailed, "Google ログインを始められません")
	if s.d.Google == nil {
		s.logger().WarnContext(ctx, "google login is not configured")
		return nil, failed
	}
	st.ExpiresAt = s.d.Now().Add(GoogleStateTTL).Unix()
	for _, dst := range []*string{&st.State, &st.Nonce, &st.Verifier} {
		v, err := randomToken()
		if err != nil {
			return nil, err
		}
		*dst = v
	}
	url, err := s.d.Google.AuthURL(ctx, port.GoogleAuthRequest{
		State: st.State, Nonce: st.Nonce, Verifier: st.Verifier, ForceLogin: st.Purpose == googlePurposeReauth,
	})
	if err != nil {
		s.logger().WarnContext(ctx, "google login start failed", slog.String("error", err.Error()))
		return nil, failed
	}
	payload, err := json.Marshal(st)
	if err != nil {
		return nil, fmt.Errorf("途中の情報（Google ログイン）: %w", err)
	}
	return &GoogleStart{RedirectURL: url, StateCookie: s.d.States.Seal(payload)}, nil
}

// GoogleCallbackInput は A-06 の入力。
type GoogleCallbackInput struct {
	Code        string
	State       string
	Error       string // Google で「キャンセル」を押したときなど
	StateCookie string
	ClientIP    string
}

// GoogleResult は A-06 の結果。失敗したときも、戻り先（Next）が分かっていれば入れて返す。
type GoogleResult struct {
	Result
	Next        string
	TermsAgreed bool // false なら S-13 へ
	IsReauth    bool // 本人確認のやり直しだった（成功も失敗も S-12 へ戻す。Session は空）
	Reauth      *Reauth
}

// CompleteGoogle は、Google から戻ってきた人をログインさせる（A-06、14 の 5.1・5.3）。
// 初めての人はユーザーを作る（規約は未同意なので、S-13 を通るまで先へ進めない）。
func (s *Service) CompleteGoogle(ctx context.Context, in GoogleCallbackInput) (*GoogleResult, error) {
	failed := apperror.Invalid(user.CodeGoogleAuthFailed, "Google ログインに失敗しました")
	now := s.d.Now().UTC()
	out := &GoogleResult{Next: DefaultNext}

	st, ok := s.openGoogleState(in.StateCookie, in.State, now)
	if !ok || s.d.Google == nil {
		return out, failed
	}
	out.Next = SafeNext(st.Next)
	out.IsReauth = st.Purpose == googlePurposeReauth
	if in.Error != "" || in.Code == "" {
		return out, failed
	}
	// Google への問い合わせを連打させない（ログインと同じ数え方。13 の 7.1）
	if out.IsReauth {
		if err := s.hitReauth(ctx, st.UserID); err != nil {
			return out, err
		}
	} else if err := s.hit(ctx, "login:ip:"+in.ClientIP, s.cfg.Limits.LoginIPPerMin, time.Minute); err != nil {
		return out, err
	}

	id, err := s.d.Google.Exchange(ctx, in.Code, st.Verifier, st.Nonce)
	if err != nil {
		s.logger().WarnContext(ctx, "google login failed", slog.String("error", err.Error()))
		return out, failed
	}
	if out.IsReauth {
		return out, s.completeReauth(ctx, out, id, st.UserID, now)
	}
	if !id.EmailVerified {
		return out, apperror.Invalid(user.CodeGoogleEmailNotVerified, "Google のメールアドレスが未確認です")
	}

	u, err := s.findOrCreateGoogleUser(ctx, id, now)
	if err != nil {
		return out, err
	}
	// 失敗してもログインには困らない（Login と同じ）
	_ = s.d.Tokens.DeleteExpired(ctx, u.ID, now)
	session, err := s.startSession(ctx, u.ID, now)
	if err != nil {
		return out, err
	}
	out.Result = Result{User: u, Session: session}
	out.TermsAgreed = u.AgreedTo(s.cfg.TermsVersion)
	// ログインした直後（10 分以内）は、退会の前の本人確認を飛ばせる（14 の 7章）
	out.Reauth, err = s.newReauth(u.ID, now)
	return out, err
}

// completeReauth は、Google から戻ってきた人が、出ていった本人と同じかを確かめて印を作る（14 の 7章）。
// 別の人なら REAUTH_MISMATCH。ユーザーは作らず、ログインの状態も変えない。
func (s *Service) completeReauth(ctx context.Context, out *GoogleResult, id port.GoogleIdentity, userID string, now time.Time) error {
	u, err := s.d.Users.FindByGoogleSub(ctx, id.Sub)
	if err != nil {
		return fmt.Errorf("ユーザーの読み込み（Google）: %w", err)
	}
	if u == nil || u.ID != userID {
		return apperror.Invalid(user.CodeReauthMismatch, "別の Google アカウントです")
	}
	out.Reauth, err = s.newReauth(u.ID, now)
	return err
}

// openGoogleState は、Cookie の署名・期限・目的と、URL の state が合うかを確かめる。
func (s *Service) openGoogleState(cookie, state string, now time.Time) (googleState, bool) {
	var st googleState
	if cookie == "" || state == "" {
		return st, false
	}
	payload, err := s.d.States.Open(cookie)
	if err != nil || json.Unmarshal(payload, &st) != nil {
		return googleState{}, false
	}
	ok := st.State != "" && subtle.ConstantTimeCompare([]byte(st.State), []byte(state)) == 1 &&
		(st.Purpose == googlePurposeLogin || st.Purpose == googlePurposeReauth && st.UserID != "") && now.Unix() < st.ExpiresAt
	return st, ok
}

// findOrCreateGoogleUser は 14 の 5.3 の場合分け。自動で結びつけない（2.3）。
func (s *Service) findOrCreateGoogleUser(ctx context.Context, id port.GoogleIdentity, now time.Time) (*user.User, error) {
	u, err := s.d.Users.FindByGoogleSub(ctx, id.Sub)
	if err != nil {
		return nil, fmt.Errorf("ユーザーの読み込み（Google）: %w", err)
	}
	if u != nil {
		return u, nil
	}

	email := user.NormalizeEmail(id.Email)
	if err := user.ValidateEmail(email); err != nil {
		return nil, apperror.Invalid(user.CodeGoogleAuthFailed, "Google のメールアドレスが使えません")
	}
	u = &user.User{
		ID:              s.d.NewID(),
		Email:           email,
		GoogleSub:       &id.Sub,
		DisplayName:     user.DisplayNameFromGoogle(id.Name),
		EmailVerifiedAt: &now,
		CreatedAt:       now,
	}
	err = s.d.Users.Create(ctx, u)
	if err == nil {
		return u, nil
	}
	if !errors.Is(err, port.ErrDuplicate) {
		return nil, fmt.Errorf("ユーザーの作成（Google）: %w", err)
	}

	// 同じ人がほぼ同時に 2 回来たなら、先に作られたほうを使う
	if same, err := s.d.Users.FindByGoogleSub(ctx, id.Sub); err != nil {
		return nil, fmt.Errorf("ユーザーの読み込み（Google）: %w", err)
	} else if same != nil {
		return same, nil
	}
	existing, err := s.d.Users.FindByEmail(ctx, email)
	if err != nil {
		return nil, fmt.Errorf("登録済みかの確認: %w", err)
	}
	if existing != nil && existing.HasPassword() {
		return nil, apperror.Conflict(user.CodeEmailUsesPassword)
	}
	// 同じアドレスの、別の Google アカウントの人がいる（まれ）。他人のアカウントには入れない
	return nil, apperror.Invalid(user.CodeGoogleAuthFailed, "Google ログインに失敗しました")
}
