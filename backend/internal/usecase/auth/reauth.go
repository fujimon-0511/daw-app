package auth

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"time"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
)

// ReauthTTL は、本人確認のやり直しの印（__Host-reauth）の期限（14 の 3.2・7章）。
const ReauthTTL = 10 * time.Minute

// Reauth は、本人確認をやり直した印。
type Reauth struct {
	Cookie     string // __Host-reauth に入れる値（署名付き）
	ValidUntil time.Time
}

// reauthMark は __Host-reauth の中身（14 の 7章：ユーザーID と期限）。
type reauthMark struct {
	UserID    string `json:"sub"`
	ExpiresAt int64  `json:"exp"`
}

func (s *Service) newReauth(userID string, now time.Time) (*Reauth, error) {
	until := now.Add(ReauthTTL).Truncate(time.Second)
	payload, err := json.Marshal(reauthMark{UserID: userID, ExpiresAt: until.Unix()})
	if err != nil {
		return nil, fmt.Errorf("本人確認の印: %w", err)
	}
	return &Reauth{Cookie: s.d.Reauth.Seal(payload), ValidUntil: until}, nil
}

// Reauthenticate は、メールの人の本人確認のやり直し（A-11、14 の 7章）。規約の同意は確かめない（14 の 8.1）。
func (s *Service) Reauthenticate(ctx context.Context, userID, password string) (*Reauth, error) {
	if err := s.hitReauth(ctx, userID); err != nil {
		return nil, err
	}
	u, err := s.d.Users.FindByID(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("ユーザーの読み込み: %w", err)
	}
	if u == nil {
		return nil, apperror.Unauthenticated(apperror.CodeUnauthenticated)
	}
	if !u.HasPassword() {
		return nil, apperror.Invalid(user.CodePasswordNotSet, "Google でログインする人です")
	}
	if password == "" || len(password) > user.MaxPasswordBytes || !s.d.Hasher.Compare(*u.PasswordHash, password) {
		return nil, apperror.Unauthenticated(user.CodeInvalidCredentials)
	}
	return s.newReauth(u.ID, s.d.Now().UTC())
}

// hitReauth は、本人確認のやり直しの回数を数える（同じユーザー 5 回/15 分。13 の 7.1）。
func (s *Service) hitReauth(ctx context.Context, userID string) error {
	return s.hit(ctx, "reauth:user:"+userID, s.cfg.Limits.ReauthPer15Min, 15*time.Minute)
}

// ReauthValidUntil は、印がその人のもので期限内なら、その期限を返す（A-12 の reauthValidUntil）。だめなら nil。
func (s *Service) ReauthValidUntil(userID, cookie string) *time.Time {
	if userID == "" || cookie == "" {
		return nil
	}
	payload, err := s.d.Reauth.Open(cookie)
	if err != nil {
		return nil
	}
	var m reauthMark
	if json.Unmarshal(payload, &m) != nil || m.UserID != userID || s.d.Now().Unix() >= m.ExpiresAt {
		return nil
	}
	until := time.Unix(m.ExpiresAt, 0).UTC()
	return &until
}

// DeleteAccount は退会（A-16、14 の 7章、03 の 4.8）。users の行を消すと、曲・トークンも DB が一緒に消す
// （すべての端末で、次の更新からログインできなくなる）。消したデータは元に戻せない。
func (s *Service) DeleteAccount(ctx context.Context, userID, reauthCookie string) error {
	if s.ReauthValidUntil(userID, reauthCookie) == nil {
		return apperror.Forbidden(user.CodeReauthRequired)
	}
	if err := s.d.Users.Delete(ctx, userID); err != nil {
		return fmt.Errorf("退会: %w", err)
	}
	s.logger().InfoContext(ctx, "account deleted", slog.String("user_id", userID))
	return nil
}
