package persistence_test

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence"
)

// 退会（03 の 4.8、#143）：その人のデータはすべて消え、ほかの人のデータは 1 行も減らない
func TestUserRepository_DeleteRemovesOnlyOwnData(t *testing.T) {
	db := openAuthDB(t)
	repo := persistence.NewUserRepository(db)
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		require.NoError(t, db.Gorm().Exec(sql, args...).Error)
	}
	for _, u := range []struct{ id, email, n string }{{userA, "a@example.com", "a"}, {userB, "b@example.com", "b"}} {
		require.NoError(t, repo.Create(ctx, newUser(u.id, u.email)))
		id := func(kind string) string { return "0193f6a2-0000-7000-8000-0000000000" + kind + u.n }
		exec(`INSERT INTO songs (id, user_id, title, data) VALUES (?, ?, '曲', '{}')`, id("1"), u.id)
		exec(`INSERT INTO song_versions (id, song_id, kind, label, data) VALUES (?, ?, 'manual', '版', '{}')`, id("2"), id("1"))
		exec(`INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expires_at) VALUES (?, ?, repeat(?, 64), ?, now() + interval '1 day')`, id("3"), u.id, u.n, id("4"))
		exec(`INSERT INTO email_tokens (id, user_id, purpose, token_hash, expires_at) VALUES (?, ?, 'verify_email', repeat(?, 64), now() + interval '1 day')`, id("5"), u.id, u.n)
	}

	require.NoError(t, repo.Delete(ctx, userA))

	for table, where := range map[string]string{
		"users": "id = ?", "songs": "user_id = ?", "refresh_tokens": "user_id = ?", "email_tokens": "user_id = ?",
		"song_versions": "song_id IN (SELECT id FROM songs WHERE user_id = ?)",
	} {
		var all, others int64
		require.NoError(t, db.Gorm().Table(table).Count(&all).Error)
		require.NoError(t, db.Gorm().Table(table).Where(where, userB).Count(&others).Error)
		assert.EqualValues(t, 1, all, "%s：残るのは 1 行だけ", table)
		assert.EqualValues(t, 1, others, "%s：残ったのはほかの人の行", table)
	}
	// 同じアドレスで、すぐにまた登録できる
	require.NoError(t, repo.Create(ctx, newUser(userA, "a@example.com")))
}
