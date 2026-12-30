package persistence

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"

	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// ---- email_tokens（03 の 4.5） ----

type emailTokenRow struct {
	ID        string     `gorm:"column:id;primaryKey"`
	UserID    string     `gorm:"column:user_id"`
	Purpose   string     `gorm:"column:purpose"`
	TokenHash string     `gorm:"column:token_hash"`
	ExpiresAt time.Time  `gorm:"column:expires_at"`
	UsedAt    *time.Time `gorm:"column:used_at"`
}

func (emailTokenRow) TableName() string { return "email_tokens" }

func (r *emailTokenRow) toPort() *port.EmailToken {
	return &port.EmailToken{ID: r.ID, UserID: r.UserID, Purpose: r.Purpose, TokenHash: r.TokenHash, ExpiresAt: r.ExpiresAt, UsedAt: r.UsedAt}
}

// EmailTokenRepository は port.EmailTokenRepository の実装（GORM）。
type EmailTokenRepository struct{ db *DB }

// NewEmailTokenRepository は EmailTokenRepository を作る。
func NewEmailTokenRepository(db *DB) *EmailTokenRepository { return &EmailTokenRepository{db: db} }

// Create は 1 行作る。同じハッシュがあれば port.ErrDuplicate。
func (r *EmailTokenRepository) Create(ctx context.Context, t port.EmailToken) error {
	row := emailTokenRow{ID: t.ID, UserID: t.UserID, Purpose: t.Purpose, TokenHash: t.TokenHash, ExpiresAt: t.ExpiresAt, UsedAt: t.UsedAt}
	if err := r.db.conn(ctx).Create(&row).Error; err != nil {
		if isUniqueViolation(err) {
			return port.ErrDuplicate
		}
		return err
	}
	return nil
}

// FindByHash はハッシュで探す。
func (r *EmailTokenRepository) FindByHash(ctx context.Context, hash string) (*port.EmailToken, error) {
	var row emailTokenRow
	err := r.db.conn(ctx).Where("token_hash = ?", hash).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return row.toPort(), nil
}

// MarkUsed は、まだ使っていなければ使用済みにする（UPDATE ... WHERE used_at IS NULL で、同時に来ても片方だけ）。
func (r *EmailTokenRepository) MarkUsed(ctx context.Context, id string, at time.Time) (bool, error) {
	res := r.db.conn(ctx).Model(&emailTokenRow{}).Where("id = ? AND used_at IS NULL", id).Update("used_at", at)
	if res.Error != nil {
		return false, res.Error
	}
	return res.RowsAffected == 1, nil
}

// DeleteUnused は、その人のその目的の、まだ使っていない行を消す。
func (r *EmailTokenRepository) DeleteUnused(ctx context.Context, userID, purpose string) error {
	return r.db.conn(ctx).Where("user_id = ? AND purpose = ? AND used_at IS NULL", userID, purpose).Delete(&emailTokenRow{}).Error
}
