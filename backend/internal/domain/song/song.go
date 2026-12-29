package song

import (
	"strings"
	"time"
	"unicode/utf8"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
)

// 曲の API のエラーコード（11 の 3.3）
const (
	CodeNotFound      = "SONG_NOT_FOUND"
	CodeLimitExceeded = "SONG_LIMIT_EXCEEDED"
	CodeConflict      = "SONG_CONFLICT"
)

// 曲名・説明の長さ（03 の 4.2）
const (
	MaxTitleLength       = 50
	MaxDescriptionLength = 200
)

// Song は曲 1 つ（03 の T-02 songs）。
type Song struct {
	ID          string
	UserID      string // 持ち主
	Title       string
	Description string
	Data        []byte // 曲データの JSON（01）。一覧では読み込まない（nil）
	Revision    int    // 更新番号。曲データを保存するたびに 1 増える（曲名などの変更では増えない）
	IsPublic    bool
	PublishedAt *time.Time
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

// NormalizeTitle は曲名の前後の空白を取る。
func NormalizeTitle(s string) string { return strings.TrimSpace(s) }

// ValidateTitle は曲名（1〜50 文字）を確かめる。空白を取ったあとの値を渡す。
func ValidateTitle(title string) error {
	n := utf8.RuneCountInString(title)
	switch {
	case n == 0:
		return apperror.Validation(apperror.Detail{Field: "title", Reason: apperror.ReasonRequired})
	case n > MaxTitleLength:
		return apperror.Validation(apperror.Detail{Field: "title", Reason: apperror.ReasonTooLong})
	}
	return nil
}

// ValidateDescription は説明（0〜200 文字）を確かめる。
func ValidateDescription(description string) error {
	if utf8.RuneCountInString(description) > MaxDescriptionLength {
		return apperror.Validation(apperror.Detail{Field: "description", Reason: apperror.ReasonTooLong})
	}
	return nil
}
