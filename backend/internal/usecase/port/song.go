package port

import (
	"context"
	"time"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/song"
	"github.com/fujimon-0511/daw-app/backend/internal/domain/user"
)

// UserFinder は、曲の usecase がログイン中のユーザーを調べるのに使う（UserRepository の一部）。
type UserFinder interface {
	FindByID(ctx context.Context, id string) (*user.User, error)
}

// SongRepository は songs の読み書き（03 の 4.2）。実装は infrastructure/persistence。
//
// 曲を 1 つ指す操作は、すべて userID（持ち主）を受け取り、SQL の WHERE に user_id = ? を入れる（14 の 8.2）。
// 持ち主が違う・曲が無いときは、どちらも「見つからない」（nil・false）として返す。
type SongRepository interface {
	// List は、その人の曲を更新が新しい順に返す。曲データ（Data）は読み込まない。
	List(ctx context.Context, userID string) ([]*song.Song, error)
	// CountForUpdate は、トランザクションの中で、ユーザーの行をロックしてから曲の数を数える（03 の 4.2：同時に作って上限を超えないように）。
	CountForUpdate(ctx context.Context, userID string) (int64, error)
	Create(ctx context.Context, s *song.Song) error
	// Find は曲を 1 つ読む。持ち主が違う・無いときは (nil, nil)。
	Find(ctx context.Context, id, userID string) (*song.Song, error)
	// FindForUpdate は Find と同じだが、行をロックする（トランザクションの中で呼ぶ。同時の変更で片方が消えないように）。
	FindForUpdate(ctx context.Context, id, userID string) (*song.Song, error)
	// SaveData は、更新番号が合うときだけ曲データを置き換えて番号を 1 増やす。合わなければ ok=false。
	SaveData(ctx context.Context, id, userID string, data []byte, revision int) (newRevision int, updatedAt time.Time, ok bool, err error)
	// UpdateMeta は曲名・説明・公開設定を変える（更新番号は増やさない）。ok=false なら見つからない。
	UpdateMeta(ctx context.Context, s *song.Song) (ok bool, err error)
	// Delete は曲を消す。ok=false なら見つからない。
	Delete(ctx context.Context, id, userID string) (ok bool, err error)
}
