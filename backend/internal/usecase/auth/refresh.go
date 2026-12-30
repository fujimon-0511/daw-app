package auth

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"time"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
)

// ReuseGracePeriod の間に来た使用済みの更新用トークンは、2 つのタブがほぼ同時に更新しただけとみなす（14 の 3.3）。
const ReuseGracePeriod = 10 * time.Second

// RefreshResult は A-03 の結果。
type RefreshResult struct {
	// Refreshed が false のときは、ほかのタブが少し前に更新済み。Session は空で、Cookie は変えない
	Refreshed bool
	Session   Session
}

// Refresh は更新用トークンを取り替え、新しいアクセストークンを出す（A-03、14 の 3.3、03 の 4.4）。
func (s *Service) Refresh(ctx context.Context, refreshToken string) (*RefreshResult, error) {
	invalid := apperror.Unauthenticated(user.CodeRefreshInvalid)
	if refreshToken == "" {
		return nil, invalid
	}
	now := s.d.Now().UTC()

	row, err := s.d.Tokens.FindByHash(ctx, sha256Hex(refreshToken))
	if err != nil {
		return nil, fmt.Errorf("更新用トークンの読み込み: %w", err)
	}
	if row == nil || !now.Before(row.ExpiresAt) {
		return nil, invalid
	}

	if row.UsedAt != nil {
		return s.reused(ctx, row.UserID, row.FamilyID, *row.UsedAt, now)
	}
	// 使用済みにすることと新しいトークンの保存は 1 つのトランザクションで行う。
	// 保存に失敗したら使用済みも取り消され、同じトークンでやり直せる。
	// 行のロックで、同時に来たログアウト（家族ごと削除）とも順番がそろう
	var session Session
	won := false
	err = s.d.Tx.WithinTx(ctx, func(ctx context.Context) error {
		var err error
		won, err = s.d.Tokens.MarkUsed(ctx, row.ID, now)
		if err != nil {
			return fmt.Errorf("更新用トークンを使用済みにする: %w", err)
		}
		if !won {
			return nil
		}
		session, err = s.issueInFamily(ctx, row.UserID, row.FamilyID, now)
		return err
	})
	if err != nil {
		return nil, err
	}
	if !won {
		// ほぼ同時に来たほかの呼び出しが先に使った（今使ったばかりなので猶予の中）
		return &RefreshResult{Refreshed: false}, nil
	}

	// その人の期限切れの行も消す（03 の 4.4）。失敗しても更新はできたので続ける
	_ = s.d.Tokens.DeleteExpired(ctx, row.UserID, now)
	return &RefreshResult{Refreshed: true, Session: session}, nil
}

// reused は、使用済みのトークンがまた来たときの扱い。10 秒以内なら「更新済み」、それより後は盗まれた疑い。
func (s *Service) reused(ctx context.Context, userID, familyID string, usedAt, now time.Time) (*RefreshResult, error) {
	if now.Sub(usedAt) <= ReuseGracePeriod {
		return &RefreshResult{Refreshed: false}, nil
	}
	if err := s.d.Tokens.DeleteFamily(ctx, userID, familyID); err != nil {
		return nil, fmt.Errorf("盗まれた疑いの家族の削除: %w", err)
	}
	// セキュリティに関わるので WARN（13 の 5.5）。トークンは出さない
	s.logger().WarnContext(ctx, "refresh token reused", slog.String("user_id", userID), slog.String("family_id", familyID))
	return nil, apperror.Unauthenticated(user.CodeRefreshInvalid)
}

// Me は A-12 の中身（11 の 3.2）。
type Me struct {
	User                *user.User
	TermsAgreed         bool
	TermsAgreedBefore   bool // 前の版も含めて、同意したことがあるか（false なら S-13 に表示名の欄を出す）
	CurrentTermsVersion string
	IsAdmin             bool
}

// GetMe は自分の情報を返す（A-12）。ユーザーがもういなければ 401 UNAUTHENTICATED。
// 規約・メール確認・管理者は JWT に入れず、その都度 DB を読む（14 の 3.1）。
func (s *Service) GetMe(ctx context.Context, userID string) (*Me, error) {
	u, err := s.d.Users.FindByID(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("ユーザーの読み込み: %w", err)
	}
	if u == nil {
		return nil, apperror.Unauthenticated(apperror.CodeUnauthenticated)
	}
	return s.toMe(u), nil
}

// UpdateDisplayName は表示名を変える（A-13）。規約の今の版に同意していなければ 403 TERMS_NOT_AGREED（14 の 8.1）。
func (s *Service) UpdateDisplayName(ctx context.Context, userID, displayName string) (*Me, error) {
	me, err := s.GetMe(ctx, userID)
	if err != nil {
		return nil, err
	}
	if !me.TermsAgreed {
		return nil, apperror.Forbidden(user.CodeTermsNotAgreed)
	}
	name := user.NormalizeDisplayName(displayName)
	if err := user.ValidateDisplayName(name); err != nil {
		return nil, err
	}
	if err := s.d.Users.UpdateDisplayName(ctx, userID, name); err != nil {
		return nil, fmt.Errorf("表示名の変更: %w", err)
	}
	me.User.DisplayName = name
	return me, nil
}

// AgreeToTerms は規約の今の版に同意する（A-15、14 の 2.2）。規約の判定はしない（同意するための API なので）。
// 今の版と違えば 400 TERMS_VERSION_MISMATCH（画面が古い版を出したまま送ったとき）。
// displayName は、Google で初めて来た人が S-13 で直した表示名（14 の 2.2。nil なら変えない）。
func (s *Service) AgreeToTerms(ctx context.Context, userID, version string, displayName *string) (*Me, error) {
	me, err := s.GetMe(ctx, userID)
	if err != nil {
		return nil, err
	}
	if version != s.cfg.TermsVersion {
		return nil, apperror.Invalid(user.CodeTermsVersionMismatch, "規約の版が今の版と違います")
	}
	name := me.User.DisplayName
	if displayName != nil {
		name = user.NormalizeDisplayName(*displayName)
		if err := user.ValidateDisplayName(name); err != nil {
			return nil, err
		}
	}
	now := s.d.Now().UTC()
	// 表示名と同意は一緒に記録する（片方だけ残らないように）
	err = s.d.Tx.WithinTx(ctx, func(ctx context.Context) error {
		if name != me.User.DisplayName {
			if err := s.d.Users.UpdateDisplayName(ctx, userID, name); err != nil {
				return fmt.Errorf("表示名の変更: %w", err)
			}
		}
		if err := s.d.Users.UpdateTermsAgreement(ctx, userID, version, now); err != nil {
			return fmt.Errorf("規約への同意の記録: %w", err)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	me.User.DisplayName = name
	me.User.TermsVersion = &version
	me.User.TermsAgreedAt = &now
	me.TermsAgreed = true
	me.TermsAgreedBefore = true
	return me, nil
}

func (s *Service) toMe(u *user.User) *Me {
	return &Me{
		User:                u,
		TermsAgreed:         u.AgreedTo(s.cfg.TermsVersion),
		TermsAgreedBefore:   u.TermsVersion != nil,
		CurrentTermsVersion: s.cfg.TermsVersion,
		// 管理者は「メール確認済み かつ ADMIN_EMAILS に入っている人」（14 の 8.3）
		IsAdmin: u.IsVerified() && slices.Contains(s.cfg.AdminEmails, u.Email),
	}
}

func (s *Service) logger() *slog.Logger {
	if s.d.Logger != nil {
		return s.d.Logger
	}
	return slog.New(slog.DiscardHandler)
}
