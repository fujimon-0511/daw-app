package persistence

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// ---- トランザクション ----

type txKey struct{}

// Transactor は port.Transactor の実装。トランザクションを ctx に入れて、リポジトリに使わせる。
type Transactor struct{ db *DB }

// NewTransactor は Transactor を作る。
func NewTransactor(db *DB) *Transactor { return &Transactor{db: db} }

// WithinTx は fn を 1 つのトランザクションの中で動かす。fn がエラーを返すと全部取り消す。
func (t *Transactor) WithinTx(ctx context.Context, fn func(ctx context.Context) error) error {
	return t.db.gorm.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return fn(context.WithValue(ctx, txKey{}, tx))
	})
}

// conn は、ctx にトランザクションがあればそれを、無ければふつうの接続を返す。
func (d *DB) conn(ctx context.Context) *gorm.DB {
	if tx, ok := ctx.Value(txKey{}).(*gorm.DB); ok {
		return tx.WithContext(ctx)
	}
	return d.gorm.WithContext(ctx)
}

// isUniqueViolation は、一意の制約に引っかかったエラーか（PostgreSQL の 23505）。
func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

// ---- users（03 の 4.1） ----

type userRow struct {
	ID              string     `gorm:"column:id;primaryKey"`
	Email           string     `gorm:"column:email"`
	PasswordHash    *string    `gorm:"column:password_hash"`
	GoogleSub       *string    `gorm:"column:google_sub"`
	DisplayName     string     `gorm:"column:display_name"`
	EmailVerifiedAt *time.Time `gorm:"column:email_verified_at"`
	TermsVersion    *string    `gorm:"column:terms_version"`
	TermsAgreedAt   *time.Time `gorm:"column:terms_agreed_at"`
	CreatedAt       time.Time  `gorm:"column:created_at;<-:false"` // DB の now() に任せる
}

func (userRow) TableName() string { return "users" }

func (r *userRow) toDomain() *user.User {
	return &user.User{
		ID:              r.ID,
		Email:           r.Email,
		PasswordHash:    r.PasswordHash,
		GoogleSub:       r.GoogleSub,
		DisplayName:     r.DisplayName,
		EmailVerifiedAt: r.EmailVerifiedAt,
		TermsVersion:    r.TermsVersion,
		TermsAgreedAt:   r.TermsAgreedAt,
		CreatedAt:       r.CreatedAt,
	}
}

// UserRepository は port.UserRepository の実装（GORM。00 の 6章）。
type UserRepository struct{ db *DB }

// NewUserRepository は UserRepository を作る。
func NewUserRepository(db *DB) *UserRepository { return &UserRepository{db: db} }

func (r *UserRepository) findOne(q *gorm.DB) (*user.User, error) {
	var row userRow
	err := q.Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return row.toDomain(), nil
}

// FindByEmail はメールアドレス（小文字にそろえたもの）で探す。
func (r *UserRepository) FindByEmail(ctx context.Context, email string) (*user.User, error) {
	return r.findOne(r.db.conn(ctx).Where("email = ?", email))
}

// FindByID は ID で探す。
func (r *UserRepository) FindByID(ctx context.Context, id string) (*user.User, error) {
	return r.findOne(r.db.conn(ctx).Where("id = ?", id))
}

// FindByGoogleSub は Google のアカウントの番号で探す。
func (r *UserRepository) FindByGoogleSub(ctx context.Context, sub string) (*user.User, error) {
	return r.findOne(r.db.conn(ctx).Where("google_sub = ?", sub))
}

// LockByEmail は行をロックして読む（SELECT ... FOR UPDATE）。トランザクションの中で呼ぶ。
func (r *UserRepository) LockByEmail(ctx context.Context, email string) (*user.User, error) {
	return r.findOne(r.db.conn(ctx).Clauses(clause.Locking{Strength: "UPDATE"}).Where("email = ?", email))
}

// Create はユーザーを作る。同じメールアドレスか Google の番号があれば port.ErrDuplicate。
func (r *UserRepository) Create(ctx context.Context, u *user.User) error {
	row := userRow{
		ID:              u.ID,
		Email:           u.Email,
		PasswordHash:    u.PasswordHash,
		GoogleSub:       u.GoogleSub,
		DisplayName:     u.DisplayName,
		EmailVerifiedAt: u.EmailVerifiedAt,
		TermsVersion:    u.TermsVersion,
		TermsAgreedAt:   u.TermsAgreedAt,
	}
	if err := r.db.conn(ctx).Create(&row).Error; err != nil {
		if isUniqueViolation(err) {
			return port.ErrDuplicate
		}
		return err
	}
	return nil
}

// Delete はユーザーを消す（曲・トークンも一緒に消える。03 の 4.8）。
func (r *UserRepository) Delete(ctx context.Context, id string) error {
	return r.db.conn(ctx).Where("id = ?", id).Delete(&userRow{}).Error
}

// CountSongs はその人の曲の数。
func (r *UserRepository) CountSongs(ctx context.Context, userID string) (int64, error) {
	var n int64
	err := r.db.conn(ctx).Table("songs").Where("user_id = ?", userID).Count(&n).Error
	return n, err
}

// UpdateDisplayName は表示名を変える。
func (r *UserRepository) UpdateDisplayName(ctx context.Context, id, displayName string) error {
	res := r.db.conn(ctx).Model(&userRow{}).Where("id = ?", id).Update("display_name", displayName)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return fmt.Errorf("表示名の変更: ユーザーが見つからない")
	}
	return nil
}

// UpdateTermsAgreement は、同意した規約の版と日時を記録する（A-15）。
func (r *UserRepository) UpdateTermsAgreement(ctx context.Context, id, version string, at time.Time) error {
	res := r.db.conn(ctx).Model(&userRow{}).Where("id = ?", id).
		Updates(map[string]any{"terms_version": version, "terms_agreed_at": at})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return fmt.Errorf("規約への同意の記録: ユーザーが見つからない")
	}
	return nil
}

// MarkEmailVerified は、まだ確認していなければ確認した日時を入れる（確認済みなら変えない）。
func (r *UserRepository) MarkEmailVerified(ctx context.Context, id string, at time.Time) error {
	res := r.db.conn(ctx).Model(&userRow{}).Where("id = ?", id).
		Update("email_verified_at", gorm.Expr("COALESCE(email_verified_at, ?)", at))
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return fmt.Errorf("確認済みにする: ユーザーが見つからない")
	}
	return nil
}

// UpdatePasswordHash はパスワードのハッシュを書き換える（A-10）。
func (r *UserRepository) UpdatePasswordHash(ctx context.Context, id, hash string) error {
	res := r.db.conn(ctx).Model(&userRow{}).Where("id = ?", id).Update("password_hash", hash)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return fmt.Errorf("パスワードの書き換え: ユーザーが見つからない")
	}
	return nil
}

// ---- refresh_tokens（03 の 4.4） ----

type refreshTokenRow struct {
	ID        string     `gorm:"column:id;primaryKey"`
	UserID    string     `gorm:"column:user_id"`
	TokenHash string     `gorm:"column:token_hash"`
	FamilyID  string     `gorm:"column:family_id"`
	ExpiresAt time.Time  `gorm:"column:expires_at"`
	UsedAt    *time.Time `gorm:"column:used_at"`
}

func (refreshTokenRow) TableName() string { return "refresh_tokens" }

// RefreshTokenRepository は port.RefreshTokenRepository の実装。
type RefreshTokenRepository struct{ db *DB }

// NewRefreshTokenRepository は RefreshTokenRepository を作る。
func NewRefreshTokenRepository(db *DB) *RefreshTokenRepository {
	return &RefreshTokenRepository{db: db}
}

// Create は 1 行作る。
func (r *RefreshTokenRepository) Create(ctx context.Context, t port.RefreshToken) error {
	row := refreshTokenRow{ID: t.ID, UserID: t.UserID, TokenHash: t.TokenHash, FamilyID: t.FamilyID, ExpiresAt: t.ExpiresAt, UsedAt: t.UsedAt}
	if err := r.db.conn(ctx).Create(&row).Error; err != nil {
		if isUniqueViolation(err) {
			return port.ErrDuplicate
		}
		return err
	}
	return nil
}

// FindByHash はハッシュで探す。
func (r *RefreshTokenRepository) FindByHash(ctx context.Context, hash string) (*port.RefreshToken, error) {
	var row refreshTokenRow
	err := r.db.conn(ctx).Where("token_hash = ?", hash).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &port.RefreshToken{ID: row.ID, UserID: row.UserID, TokenHash: row.TokenHash, FamilyID: row.FamilyID, ExpiresAt: row.ExpiresAt, UsedAt: row.UsedAt}, nil
}

// MarkUsed は、まだ使っていなければ使用済みにする（UPDATE ... WHERE used_at IS NULL で、同時に来ても片方だけ）。
func (r *RefreshTokenRepository) MarkUsed(ctx context.Context, id string, at time.Time) (bool, error) {
	res := r.db.conn(ctx).Model(&refreshTokenRow{}).Where("id = ? AND used_at IS NULL", id).Update("used_at", at)
	if res.Error != nil {
		return false, res.Error
	}
	return res.RowsAffected == 1, nil
}

// DeleteFamily は、その人のその家族の行を消す。
func (r *RefreshTokenRepository) DeleteFamily(ctx context.Context, userID, familyID string) error {
	return r.db.conn(ctx).Where("user_id = ? AND family_id = ?", userID, familyID).Delete(&refreshTokenRow{}).Error
}

// DeleteExpired は、その人の期限切れの行を消す。
func (r *RefreshTokenRepository) DeleteExpired(ctx context.Context, userID string, now time.Time) error {
	return r.db.conn(ctx).Where("user_id = ? AND expires_at <= ?", userID, now).Delete(&refreshTokenRow{}).Error
}

// DeleteAllForUser は、その人の行をすべて消す（パスワードの再設定。14 の 3.4）。
func (r *RefreshTokenRepository) DeleteAllForUser(ctx context.Context, userID string) error {
	return r.db.conn(ctx).Where("user_id = ?", userID).Delete(&refreshTokenRow{}).Error
}
