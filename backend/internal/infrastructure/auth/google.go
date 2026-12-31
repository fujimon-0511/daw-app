package auth

import (
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// GoogleIssuer は本物の Google（OpenID Connect の発行元）。
const GoogleIssuer = "https://accounts.google.com"

// googleTimeout は、Google への 1 回の問い合わせの上限。
const googleTimeout = 10 * time.Second

// GoogleConfig は Google ログインの設定（14 の 5.5）。
type GoogleConfig struct {
	Issuer       string // ふだんは GoogleIssuer。テストでは偽の Google
	ClientID     string
	ClientSecret string // 秘密。ログやエラーに出さない
	RedirectURL  string // APP_ORIGIN + /api/v1/auth/google/callback
}

// Google は port.GoogleProvider の実装。
type Google struct {
	cfg    GoogleConfig
	client *http.Client

	mu       sync.Mutex
	provider *oidc.Provider // 最初に使うときに読み込む（起動のときに Google が不調でも、ほかの機能は動くように）
}

// NewGoogle は Google を作る。
func NewGoogle(cfg GoogleConfig) *Google {
	return &Google{cfg: cfg, client: &http.Client{Timeout: googleTimeout}}
}

func (g *Google) load() (*oidc.Provider, *oauth2.Config, error) {
	g.mu.Lock()
	provider := g.provider
	g.mu.Unlock()
	if provider == nil {
		// 読み込みの間はロックしない（Google が遅いときに、ほかの人が順番待ちにならないように。重なって読み込んでも困らない）
		// この ctx は、あとで Google の公開鍵を読み直すときにも使われる。リクエストの ctx だと切れてしまう
		p, err := oidc.NewProvider(oidc.ClientContext(context.Background(), g.client), g.cfg.Issuer)
		if err != nil {
			return nil, nil, fmt.Errorf("発行元（Google）の設定の読み込み: %w", err)
		}
		g.mu.Lock()
		g.provider = p
		g.mu.Unlock()
		provider = p
	}
	return provider, &oauth2.Config{
		ClientID:     g.cfg.ClientID,
		ClientSecret: g.cfg.ClientSecret,
		Endpoint:     provider.Endpoint(),
		RedirectURL:  g.cfg.RedirectURL,
		Scopes:       []string{oidc.ScopeOpenID, "email", "profile"},
	}, nil
}

// AuthURL は、Google のログイン画面の URL を作る。
func (g *Google) AuthURL(_ context.Context, req port.GoogleAuthRequest) (string, error) {
	_, conf, err := g.load()
	if err != nil {
		return "", err
	}
	opts := []oauth2.AuthCodeOption{oidc.Nonce(req.Nonce), oauth2.S256ChallengeOption(req.Verifier)}
	if req.ForceLogin {
		// Google が従わないこともあるので、戻ってきた人が本人かは usecase で必ず確かめる（14 の 7章）
		opts = append(opts, oauth2.SetAuthURLParam("max_age", "0"), oauth2.SetAuthURLParam("prompt", "select_account"))
	}
	return conf.AuthCodeURL(req.State, opts...), nil
}

// Exchange は code を ID トークンに取り替えて確かめる。
func (g *Google) Exchange(ctx context.Context, code, verifier, nonce string) (port.GoogleIdentity, error) {
	provider, conf, err := g.load()
	if err != nil {
		return port.GoogleIdentity{}, err
	}
	ctx = oidc.ClientContext(ctx, g.client)
	token, err := conf.Exchange(ctx, code, oauth2.VerifierOption(verifier))
	if err != nil {
		// err には Google の返事の本文が入ることがあるので、種類だけを残す
		var re *oauth2.RetrieveError
		if errors.As(err, &re) {
			return port.GoogleIdentity{}, fmt.Errorf("code の取り替えを断られた（%s）", re.ErrorCode)
		}
		// つながらない・時間切れなど。URL（code は入らない）と理由だけなので、ログに残して調べられるようにする
		var ue *url.Error
		if errors.As(err, &ue) {
			return port.GoogleIdentity{}, fmt.Errorf("つながらない（Google）: %w", ue)
		}
		return port.GoogleIdentity{}, errors.New("code の取り替えに失敗した")
	}
	raw, ok := token.Extra("id_token").(string)
	if !ok {
		return port.GoogleIdentity{}, errors.New("ID トークンが無い")
	}
	idToken, err := provider.Verifier(&oidc.Config{ClientID: g.cfg.ClientID}).Verify(ctx, raw)
	if err != nil {
		return port.GoogleIdentity{}, fmt.Errorf("ID トークンが使えない: %w", err)
	}
	if nonce == "" || subtle.ConstantTimeCompare([]byte(idToken.Nonce), []byte(nonce)) != 1 {
		return port.GoogleIdentity{}, errors.New("nonce が合わない")
	}
	var claims struct {
		Email         string `json:"email"`
		EmailVerified bool   `json:"email_verified"`
		Name          string `json:"name"`
	}
	if err := idToken.Claims(&claims); err != nil {
		return port.GoogleIdentity{}, errors.New("ID トークンの中身が読めない")
	}
	if idToken.Subject == "" {
		return port.GoogleIdentity{}, errors.New("ID トークンに sub が無い")
	}
	return port.GoogleIdentity{Sub: idToken.Subject, Email: claims.Email, EmailVerified: claims.EmailVerified, Name: claims.Name}, nil
}
