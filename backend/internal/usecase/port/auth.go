package port

import (
	"context"
	"errors"
	"time"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
)

// ErrDuplicate は、一意であるべき値（メールアドレスなど）がもうあるときのエラー。
var ErrDuplicate = errors.New("すでにある値です")

// UserRepository は users の読み書き（03 の 4.1）。実装は infrastructure/persistence。
// 見つからないときは (nil, nil) を返す。
type UserRepository interface {
	FindByEmail(ctx context.Context, email string) (*user.User, error)
	FindByID(ctx context.Context, id string) (*user.User, error)
	// FindByGoogleSub は、Google のアカウントの番号で探す。
	FindByGoogleSub(ctx context.Context, sub string) (*user.User, error)
	// LockByEmail は、トランザクションの中で行をロックして読む（14 の 4.5：数えた直後に曲が作られないように）。
	LockByEmail(ctx context.Context, email string) (*user.User, error)
	// Create は作る。同じメールアドレスか Google の番号があれば ErrDuplicate。
	Create(ctx context.Context, u *user.User) error
	Delete(ctx context.Context, id string) error
	// CountSongs は、その人の曲の数（トランザクションの中で呼ぶ）。
	CountSongs(ctx context.Context, userID string) (int64, error)
	UpdateDisplayName(ctx context.Context, id, displayName string) error
	// UpdateTermsAgreement は、同意した規約の版と日時を記録する（A-15）。ユーザーがいなければエラー。
	UpdateTermsAgreement(ctx context.Context, id, version string, at time.Time) error
	// MarkEmailVerified は、まだ確認していなければ確認した日時を入れる（確認済みなら変えない）。ユーザーがいなければエラー。
	MarkEmailVerified(ctx context.Context, id string, at time.Time) error
	// UpdatePasswordHash はパスワードのハッシュを書き換える（A-10）。ユーザーがいなければエラー。
	UpdatePasswordHash(ctx context.Context, id, hash string) error
}

// RefreshToken は更新用トークンの 1 行（03 の 4.4）。トークンそのものは持たず、SHA-256 のハッシュだけ。
type RefreshToken struct {
	ID        string
	UserID    string
	TokenHash string // 16 進数 64 文字
	FamilyID  string // ログインのたびに新しく作り、取り替えで引き継ぐ番号（JWT の sid）
	ExpiresAt time.Time
	UsedAt    *time.Time
}

// RefreshTokenRepository は refresh_tokens の読み書き。
type RefreshTokenRepository interface {
	Create(ctx context.Context, t RefreshToken) error
	// FindByHash は、ハッシュで探す。無ければ (nil, nil)。
	FindByHash(ctx context.Context, hash string) (*RefreshToken, error)
	// MarkUsed は、まだ使っていなければ使用済みにして true。すでに使用済み（同時に来たほかの呼び出しが先）なら false。
	MarkUsed(ctx context.Context, id string, at time.Time) (bool, error)
	// DeleteFamily は、その人のその家族の行をすべて消す（ログアウト・盗まれた疑い）。
	DeleteFamily(ctx context.Context, userID, familyID string) error
	// DeleteExpired は、その人の期限切れの行を消す。
	DeleteExpired(ctx context.Context, userID string, now time.Time) error
	// DeleteAllForUser は、その人の行をすべて消す（パスワードの再設定ですべての端末をログアウト。14 の 3.4）。
	DeleteAllForUser(ctx context.Context, userID string) error
}

// メールのリンクのトークンの目的（03 の 4.5 の email_tokens.purpose）
const (
	EmailPurposeVerify = "verify_email"
	EmailPurposeReset  = "reset_password"
)

// EmailToken は、確認メール・再設定メールのリンクのトークンの 1 行（03 の 4.5）。トークンそのものは持たず、SHA-256 のハッシュだけ。
type EmailToken struct {
	ID        string
	UserID    string
	Purpose   string // EmailPurposeVerify か EmailPurposeReset
	TokenHash string // 16 進数 64 文字
	ExpiresAt time.Time
	UsedAt    *time.Time
}

// EmailTokenRepository は email_tokens の読み書き。
type EmailTokenRepository interface {
	// Create は作る。同じハッシュがあれば ErrDuplicate。
	Create(ctx context.Context, t EmailToken) error
	// FindByHash は、ハッシュで探す。無ければ (nil, nil)。
	FindByHash(ctx context.Context, hash string) (*EmailToken, error)
	// MarkUsed は、まだ使っていなければ使用済みにして true。すでに使用済み（同時に来たほかの呼び出しが先）なら false。
	MarkUsed(ctx context.Context, id string, at time.Time) (bool, error)
	// DeleteUnused は、その人のその目的の、まだ使っていない行を消す（新しいトークンを作る前。03 の 4.5）。
	DeleteUnused(ctx context.Context, userID, purpose string) error
}

// Transactor は、いくつかの読み書きを 1 つのトランザクションにまとめる。
// fn の中では、渡された ctx をリポジトリに渡すと同じトランザクションで動く。fn がエラーを返すと全部取り消す。
type Transactor interface {
	WithinTx(ctx context.Context, fn func(ctx context.Context) error) error
}

// PasswordHasher はパスワードのハッシュ化（bcrypt。14 の 6.1）。
type PasswordHasher interface {
	Hash(password string) (string, error)
	// Compare は、パスワードがハッシュと合うか。
	Compare(hash, password string) bool
	// DummyCompare は、アカウントが無いときにも同じだけ時間をかけるための計算（結果は使わない）。
	DummyCompare(password string)
}

// AccessClaims はアクセストークン（JWT）の中身（14 の 3.1）。
type AccessClaims struct {
	UserID    string // sub
	SessionID string // sid（更新用トークンの家族の番号）
	IssuedAt  time.Time
	ExpiresAt time.Time
}

// AccessTokenIssuer はアクセストークン（JWT）を作り、確かめる。
type AccessTokenIssuer interface {
	Issue(userID, sessionID string, now time.Time) (string, error)
	// Verify は署名と期限を確かめる。
	Verify(token string, now time.Time) (AccessClaims, error)
	// VerifyIgnoringExpiry は署名だけを確かめる（ログアウトで期限切れでも sid を読むため。14 の 3.4）。
	VerifyIgnoringExpiry(token string) (AccessClaims, error)
}
