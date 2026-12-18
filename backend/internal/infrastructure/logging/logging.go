// Package logging は slog の JSON ログを作る（13 の 8.1）。
//
// ログに出さないもの：パスワード、トークン、Cookie、合言葉、曲データの中身、
// メールアドレス、AI とのやりとりの文章。
package logging

import (
	"io"
	"log/slog"
)

// New は JSON 形式のロガーを作る。時刻は UTC で出す。
func New(w io.Writer, level slog.Level) *slog.Logger {
	return slog.New(slog.NewJSONHandler(w, &slog.HandlerOptions{
		Level: level,
		ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
			if len(groups) == 0 && a.Key == slog.TimeKey && a.Value.Kind() == slog.KindTime {
				a.Value = slog.TimeValue(a.Value.Time().UTC())
			}
			return a
		},
	}))
}
