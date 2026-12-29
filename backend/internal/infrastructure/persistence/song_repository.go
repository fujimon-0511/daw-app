package persistence

import (
	"context"
	"time"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/song"
)

// SongRepository は songs の読み書き（03 の 4.2）。port.SongRepository の実装。
//
// 曲を 1 つ指す SQL は、すべて WHERE に user_id = ? を入れる（持ち主の確認。14 の 8.2）。
// 曲データ（jsonb）は ::text で読み、?::jsonb で書く（形を崩さず、文字列のまま受け渡すため）。
type SongRepository struct{ db *DB }

// NewSongRepository は SongRepository を作る。
func NewSongRepository(db *DB) *SongRepository { return &SongRepository{db: db} }

type songRow struct {
	ID          string
	UserID      string
	Title       string
	Description string
	Data        string
	Revision    int
	IsPublic    bool
	PublishedAt *time.Time
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

func (r songRow) toSong() *song.Song {
	s := &song.Song{
		ID: r.ID, UserID: r.UserID, Title: r.Title, Description: r.Description,
		Revision: r.Revision, IsPublic: r.IsPublic, PublishedAt: r.PublishedAt,
		CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
	}
	if r.Data != "" {
		s.Data = []byte(r.Data)
	}
	return s
}

// List は、その人の曲を更新が新しい順に返す（曲データは読まない）。
func (r *SongRepository) List(ctx context.Context, userID string) ([]*song.Song, error) {
	var rows []songRow
	err := r.db.conn(ctx).Raw(`SELECT id, user_id, title, description, revision, is_public, published_at, created_at, updated_at
		FROM songs WHERE user_id = ? ORDER BY updated_at DESC, id DESC`, userID).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	out := make([]*song.Song, 0, len(rows))
	for _, row := range rows {
		out = append(out, row.toSong())
	}
	return out, nil
}

// CountForUpdate は、ユーザーの行をロックしてから曲の数を数える（トランザクションの中で呼ぶ）。
func (r *SongRepository) CountForUpdate(ctx context.Context, userID string) (int64, error) {
	conn := r.db.conn(ctx)
	if err := conn.Exec("SELECT id FROM users WHERE id = ? FOR UPDATE", userID).Error; err != nil {
		return 0, err
	}
	var n int64
	err := conn.Raw("SELECT count(*) FROM songs WHERE user_id = ?", userID).Scan(&n).Error
	return n, err
}

// Create は曲を作る。作成日時・更新日時は DB が入れた値で s を更新する。
func (r *SongRepository) Create(ctx context.Context, s *song.Song) error {
	var row struct{ CreatedAt, UpdatedAt time.Time }
	err := r.db.conn(ctx).Raw(`INSERT INTO songs (id, user_id, title, description, data, revision, is_public, published_at)
		VALUES (?, ?, ?, ?, ?::jsonb, ?, ?, ?) RETURNING created_at, updated_at`,
		s.ID, s.UserID, s.Title, s.Description, string(s.Data), s.Revision, s.IsPublic, s.PublishedAt).Scan(&row).Error
	if err != nil {
		return err
	}
	s.CreatedAt, s.UpdatedAt = row.CreatedAt, row.UpdatedAt
	return nil
}

// Find は曲を 1 つ読む。持ち主が違う・無いときは (nil, nil)。
func (r *SongRepository) Find(ctx context.Context, id, userID string) (*song.Song, error) {
	return r.find(ctx, id, userID, "")
}

// FindForUpdate は Find と同じだが、行をロックする（SELECT ... FOR UPDATE。トランザクションの中で呼ぶ）。
func (r *SongRepository) FindForUpdate(ctx context.Context, id, userID string) (*song.Song, error) {
	return r.find(ctx, id, userID, " FOR UPDATE")
}

func (r *SongRepository) find(ctx context.Context, id, userID, lock string) (*song.Song, error) {
	var rows []songRow
	err := r.db.conn(ctx).Raw(`SELECT id, user_id, title, description, data::text AS data, revision, is_public, published_at, created_at, updated_at
		FROM songs WHERE id = ? AND user_id = ?` + lock, id, userID).Scan(&rows).Error
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	return rows[0].toSong(), nil
}

// SaveData は、更新番号が合うときだけ曲データを置き換えて番号を 1 増やす（03 の 4.2）。
func (r *SongRepository) SaveData(ctx context.Context, id, userID string, data []byte, revision int) (int, time.Time, bool, error) {
	var rows []struct {
		Revision  int
		UpdatedAt time.Time
	}
	err := r.db.conn(ctx).Raw(`UPDATE songs SET data = ?::jsonb, revision = revision + 1
		WHERE id = ? AND user_id = ? AND revision = ? RETURNING revision, updated_at`,
		string(data), id, userID, revision).Scan(&rows).Error
	if err != nil || len(rows) == 0 {
		return 0, time.Time{}, false, err
	}
	return rows[0].Revision, rows[0].UpdatedAt, true, nil
}

// UpdateMeta は曲名・説明・公開設定を変える。更新番号は増やさない。
func (r *SongRepository) UpdateMeta(ctx context.Context, s *song.Song) (bool, error) {
	res := r.db.conn(ctx).Exec(`UPDATE songs SET title = ?, description = ?, is_public = ?, published_at = ?
		WHERE id = ? AND user_id = ?`, s.Title, s.Description, s.IsPublic, s.PublishedAt, s.ID, s.UserID)
	return res.RowsAffected > 0, res.Error
}

// Delete は曲を消す（バージョン履歴は ON DELETE CASCADE で一緒に消える）。
func (r *SongRepository) Delete(ctx context.Context, id, userID string) (bool, error) {
	res := r.db.conn(ctx).Exec("DELETE FROM songs WHERE id = ? AND user_id = ?", id, userID)
	return res.RowsAffected > 0, res.Error
}
