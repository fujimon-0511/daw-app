package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// トークンの期限（00 の 4.1、14 の 3.2）
const (
	AccessTokenTTL  = 15 * time.Minute
	RefreshTokenTTL = 30 * 24 * time.Hour
)

// 更新用トークンの長さ（ランダムな 32 バイト。14 の 3.2）
const refreshTokenBytes = 32

// Limits は、DB で数えるレート制限の上限（13 の 7.1）。
type Limits struct {
	LoginIPPerMin      int
	LoginEmailPer15Min int
	RegisterIPPerHour  int
	MailPerHour        int // 同じアドレスへのメール（確認メールの再送・再設定メール）
	MailIPPerHour      int // 同じ IP からの再設定メールの申込み
	ReauthPer15Min     int // 本人確認のやり直し（同じユーザー）
}

// Config は auth の usecase の設定。
type Config struct {
	TermsVersion string // 今の利用規約の版（TERMS_VERSION）
	Limits       Limits
	AdminEmails  []string // 管理者のメールアドレス（小文字にそろえたもの。ADMIN_EMAILS）
	AppOrigin    string   // 画面の URL（APP_ORIGIN）。メールのリンクの頭に使う（14 の 9.2）
	// ForgotPasswordWait は、A-09 の返事までの時間。0 なら DefaultForgotPasswordWait
	ForgotPasswordWait time.Duration
}

// Deps は auth の usecase が使う部品（cmd/api で本物を、テストでは偽物を入れる）。
type Deps struct {
	Users  port.UserRepository
	Tokens port.RefreshTokenRepository
	// EmailTokens・Mailer はメール確認・再設定（#61）で使う
	EmailTokens port.EmailTokenRepository
	Mailer      port.Mailer
	Tx          port.Transactor
	Hasher      port.PasswordHasher
	Issuer      port.AccessTokenIssuer
	Limiter     port.RateLimiter
	// Google・States は Google ログイン（#60）で使う。設定が無ければ Google は nil（使えない）
	Google port.GoogleProvider
	States port.StateSealer
	// Reauth は、本人確認のやり直しの印（__Host-reauth）の署名（#143）
	Reauth port.StateSealer
	Now    func() time.Time // 無ければ time.Now
	NewID  func() string    // 無ければ UUIDv7（03 の 1章）
	Logger *slog.Logger     // セキュリティに関わること（盗まれた疑い）を WARN で出す。無ければ出さない
}

// Service は、登録・ログイン・ログアウト・更新など、ログインまわりの流れ（14 の 3章・4章・6章）。
type Service struct {
	d       Deps
	cfg     Config
	bg      sync.WaitGroup // A-09 のメールの処理（返事のあとまで続くことがある）
	bgSlots chan struct{}  // A-09 を同時に扱う席（forgotPasswordMaxInFlight）
}

// NewService は Service を作る。
func NewService(d Deps, cfg Config) *Service {
	if d.Now == nil {
		d.Now = time.Now
	}
	if d.NewID == nil {
		d.NewID = func() string { return uuid.Must(uuid.NewV7()).String() }
	}
	if cfg.ForgotPasswordWait <= 0 {
		cfg.ForgotPasswordWait = DefaultForgotPasswordWait
	}
	return &Service{d: d, cfg: cfg, bgSlots: make(chan struct{}, forgotPasswordMaxInFlight)}
}

// Session は、ログインした状態を表すトークン（Cookie に入れる）。
type Session struct {
	AccessToken      string    // JWT
	RefreshToken     string    // ランダムな値そのもの（DB にはハッシュだけ）
	SessionID        string    // 家族の番号（JWT の sid）
	RefreshExpiresAt time.Time // 更新用トークンの期限
}

// Result は、登録・ログインの結果。
type Result struct {
	User    *user.User
	Session Session
}

// RegisterInput は A-01 の入力。
type RegisterInput struct {
	Email        string
	Password     string
	DisplayName  string
	TermsVersion string
	ClientIP     string // レート制限に使う（IPv6 は /64 にそろえたもの）
}

// Register はメールで新規登録し、そのままログインした状態にする（A-01、14 の 4.1・4.5・2.3）。
// 確認メールも送る。送れなくても登録は成功にする（S-08 の再送で送り直せる。14 の 4.1）。
func (s *Service) Register(ctx context.Context, in RegisterInput) (*Result, error) {
	if err := s.hit(ctx, "register:ip:"+in.ClientIP, s.cfg.Limits.RegisterIPPerHour, time.Hour); err != nil {
		return nil, err
	}

	email := user.NormalizeEmail(in.Email)
	name := user.NormalizeDisplayName(in.DisplayName)
	if err := user.ValidateRegistration(email, in.Password, name); err != nil {
		return nil, err
	}
	if in.TermsVersion != s.cfg.TermsVersion {
		return nil, apperror.Invalid(user.CodeTermsVersionMismatch, "規約の版が今の版と違います")
	}

	// bcrypt は重い（0.1〜0.3 秒）ので、トランザクションの外で計算する
	hash, err := s.d.Hasher.Hash(in.Password)
	if err != nil {
		return nil, fmt.Errorf("パスワードのハッシュ化: %w", err)
	}

	now := s.d.Now().UTC()
	u := &user.User{
		ID:            s.d.NewID(),
		Email:         email,
		PasswordHash:  &hash,
		DisplayName:   name,
		TermsVersion:  &s.cfg.TermsVersion,
		TermsAgreedAt: &now,
		CreatedAt:     now,
	}

	var verifyToken string
	err = s.d.Tx.WithinTx(ctx, func(ctx context.Context) error {
		existing, err := s.d.Users.LockByEmail(ctx, email)
		if err != nil {
			return fmt.Errorf("登録済みかの確認: %w", err)
		}
		if existing != nil {
			if err := s.replaceableOrConflict(ctx, existing, now); err != nil {
				return err
			}
			// 確認されないまま 24 時間たち、曲が 0 曲のアカウントは作り直す（14 の 4.5）
			if err := s.d.Users.Delete(ctx, existing.ID); err != nil {
				return fmt.Errorf("古いアカウントの削除: %w", err)
			}
		}
		if err := s.d.Users.Create(ctx, u); err != nil {
			if errors.Is(err, port.ErrDuplicate) {
				// ほぼ同時に同じアドレスで登録された
				return apperror.Conflict(user.CodeEmailTaken)
			}
			return fmt.Errorf("ユーザーの作成: %w", err)
		}
		// 確認メールのトークンも同じトランザクションで作る（ユーザーだけ残ってトークンが無い、を防ぐ）
		verifyToken, err = s.newEmailToken(ctx, u.ID, port.EmailPurposeVerify, now)
		return err
	})
	if err != nil {
		return nil, err
	}
	s.sendMail(ctx, verifyEmailMail(u.Email, s.link("/verify-email", verifyToken)))

	session, err := s.startSession(ctx, u.ID, now)
	if err != nil {
		return nil, err
	}
	return &Result{User: u, Session: session}, nil
}

// replaceableOrConflict は、同じアドレスの人がいるときに、作り直してよいか（nil）、だめか（エラー）を決める（14 の 2.3・4.5）。
func (s *Service) replaceableOrConflict(ctx context.Context, existing *user.User, now time.Time) error {
	if !existing.HasPassword() {
		return apperror.Conflict(user.CodeEmailUsesGoogle)
	}
	if !existing.StaleUnverified(now) {
		return apperror.Conflict(user.CodeEmailTaken)
	}
	songs, err := s.d.Users.CountSongs(ctx, existing.ID)
	if err != nil {
		return fmt.Errorf("曲の数の確認: %w", err)
	}
	if songs > 0 {
		return apperror.Conflict(user.CodeEmailTaken)
	}
	return nil
}

// LoginInput は A-02 の入力。
type LoginInput struct {
	Email    string
	Password string
	ClientIP string
}

// Login はメール・パスワードでログインする（A-02、14 の 6.1）。
// どちらが違うか、アカウントがあるかは教えない（いつも INVALID_CREDENTIALS。かかる時間もそろえる）。
func (s *Service) Login(ctx context.Context, in LoginInput) (*Result, error) {
	email := user.NormalizeEmail(in.Email)

	// 成功・失敗に関係なく、IP とメールアドレス（ハッシュ）の両方で数える（13 の 7.1）
	if err := s.hit(ctx, "login:ip:"+in.ClientIP, s.cfg.Limits.LoginIPPerMin, time.Minute); err != nil {
		return nil, err
	}
	if err := s.hit(ctx, "login:email:"+sha256Hex(email), s.cfg.Limits.LoginEmailPer15Min, 15*time.Minute); err != nil {
		return nil, err
	}

	invalid := apperror.Unauthenticated(user.CodeInvalidCredentials)
	if email == "" || in.Password == "" || len(in.Password) > user.MaxPasswordBytes {
		return nil, invalid
	}

	u, err := s.d.Users.FindByEmail(ctx, email)
	if err != nil {
		return nil, fmt.Errorf("ユーザーの読み込み: %w", err)
	}
	if u == nil || !u.HasPassword() {
		s.d.Hasher.DummyCompare(in.Password)
		return nil, invalid
	}
	if !s.d.Hasher.Compare(*u.PasswordHash, in.Password) {
		return nil, invalid
	}

	now := s.d.Now().UTC()
	// その人の期限切れの更新用トークンを消す（03 の 4.4）。失敗してもログインには困らないので続ける
	// （消し残しは毎日の片付けで消す。13 の 10章）
	_ = s.d.Tokens.DeleteExpired(ctx, u.ID, now)
	session, err := s.startSession(ctx, u.ID, now)
	if err != nil {
		return nil, err
	}
	return &Result{User: u, Session: session}, nil
}

// Logout は、アクセストークンの sid の家族を消す（A-04、14 の 3.4）。
// 期限切れでも署名が正しければ消す。トークンが無い・おかしいときは何もしない（Cookie を消すのはハンドラー）。
func (s *Service) Logout(ctx context.Context, accessToken string) error {
	if accessToken == "" {
		return nil
	}
	claims, err := s.d.Issuer.VerifyIgnoringExpiry(accessToken)
	if err != nil {
		return nil
	}
	if err := s.d.Tokens.DeleteFamily(ctx, claims.UserID, claims.SessionID); err != nil {
		return fmt.Errorf("ログアウト: %w", err)
	}
	return nil
}

// startSession は、新しい家族で更新用トークンとアクセストークンを作る（ログイン・登録のとき）。
func (s *Service) startSession(ctx context.Context, userID string, now time.Time) (Session, error) {
	return s.issueInFamily(ctx, userID, s.d.NewID(), now)
}

// issueInFamily は、決まった家族で更新用トークンを 1 つ作って保存し、アクセストークンも作る。
func (s *Service) issueInFamily(ctx context.Context, userID, familyID string, now time.Time) (Session, error) {
	raw, err := randomToken()
	if err != nil {
		return Session{}, err
	}
	expires := now.Add(RefreshTokenTTL)
	if err := s.d.Tokens.Create(ctx, port.RefreshToken{
		ID:        s.d.NewID(),
		UserID:    userID,
		TokenHash: sha256Hex(raw),
		FamilyID:  familyID,
		ExpiresAt: expires,
	}); err != nil {
		return Session{}, fmt.Errorf("更新用トークンの保存: %w", err)
	}
	access, err := s.d.Issuer.Issue(userID, familyID, now)
	if err != nil {
		return Session{}, fmt.Errorf("アクセストークンの作成: %w", err)
	}
	return Session{AccessToken: access, RefreshToken: raw, SessionID: familyID, RefreshExpiresAt: expires}, nil
}

// hit は DB でレート制限を数え、超えていれば 429 のエラーを返す。
// 数えられない（DB の不調）ときは通さず、そのままエラーにする（守りを外さない。13 の 7.3）。
func (s *Service) hit(ctx context.Context, key string, limit int, window time.Duration) error {
	res, err := s.d.Limiter.Hit(ctx, key, limit, window)
	if err != nil {
		return err
	}
	if !res.Allowed {
		return apperror.RateLimitedFor(res.RetryAfter)
	}
	return nil
}

func randomToken() (string, error) {
	b := make([]byte, refreshTokenBytes)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("ランダムな値の作成: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func sha256Hex(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}
