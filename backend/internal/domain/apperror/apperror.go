// Package apperror は、アプリのエラーを 1 つの型で表す（13 の 5.3・5.5）。
//
// domain・usecase はここの関数でエラーを作って返す。HTTP の番号には直さない。
// HTTP の返事に変えるのは interface 層の httperr だけが行う。
package apperror

import (
	"errors"
	"time"
)

// Kind はエラーの種類。HTTP の番号への対応は httperr が決める。
type Kind int

const (
	KindInternal        Kind = iota // 予期しないエラー
	KindInvalid                     // 入力が正しくない・決まりで受け付けられない
	KindUnauthenticated             // ログインしていない・トークンが使えない
	KindForbidden                   // ログインはしているが条件を満たしていない
	KindNotFound                    // 見つからない（他人の曲も含む）
	KindConflict                    // ほかの操作とぶつかった
	KindTooLarge                    // 送られた本文が大きすぎる
	KindRateLimited                 // 回数の制限を超えた
	KindUnavailable                 // DB や外部サービスが一時的に使えない
)

// 共通のエラーコード（13 の 5.3）。API ごとのコードは 11 の 3章。
const (
	CodeValidation         = "VALIDATION_ERROR"
	CodeUnauthenticated    = "UNAUTHENTICATED"
	CodeOriginNotAllowed   = "ORIGIN_NOT_ALLOWED"
	CodeNotFound           = "NOT_FOUND"
	CodeRequestTooLarge    = "REQUEST_TOO_LARGE"
	CodeRateLimited        = "RATE_LIMITED"
	CodeInternal           = "INTERNAL_ERROR"
	CodeServiceUnavailable = "SERVICE_UNAVAILABLE"
)

// 入力チェックの理由（13 の 5.1）。曲データは 01 の 5章の番号（V-01〜V-09）を使う。
const (
	ReasonRequired      = "REQUIRED"
	ReasonTooLong       = "TOO_LONG"
	ReasonTooShort      = "TOO_SHORT"
	ReasonInvalidFormat = "INVALID_FORMAT"
)

// Detail は、入力チェックのエラーで「どの項目がなぜだめか」を表す。
type Detail struct {
	Field  string `json:"field"`
	Reason string `json:"reason"`
}

// Error はアプリのエラー。
type Error struct {
	Code    string   // エラーコード（例：SONG_NOT_FOUND）
	Kind    Kind     // 種類（HTTP の番号は httperr が決める）
	Message string   // 開発者向けの短い説明。画面にはそのまま出さない
	Details []Detail // 入力チェックのエラーのときだけ
	// RetryAfter は、回数の制限のときに「あとどれだけ待てばよいか」（返事の Retry-After になる）
	RetryAfter time.Duration
}

func (e *Error) Error() string {
	if e.Message == "" {
		return e.Code
	}
	return e.Code + ": " + e.Message
}

// As は err の中から *Error を取り出す。無ければ false。
func As(err error) (*Error, bool) {
	var appErr *Error
	if errors.As(err, &appErr) {
		return appErr, true
	}
	return nil, false
}

// Validation は入力チェックのエラー（VALIDATION_ERROR）を作る。
func Validation(details ...Detail) *Error {
	return &Error{Code: CodeValidation, Kind: KindInvalid, Message: "入力内容を確認してください", Details: details}
}

// Invalid は、決まりで受け付けられないエラー（曲数の上限など）を作る。
func Invalid(code, message string) *Error {
	return &Error{Code: code, Kind: KindInvalid, Message: message}
}

// Unauthenticated はログインに関するエラーを作る（UNAUTHENTICATED・REFRESH_INVALID など）。
func Unauthenticated(code string) *Error {
	return &Error{Code: code, Kind: KindUnauthenticated}
}

// Forbidden は、ログインはしているが条件を満たしていないエラーを作る（TERMS_NOT_AGREED など）。
func Forbidden(code string) *Error {
	return &Error{Code: code, Kind: KindForbidden}
}

// NotFound は見つからないエラーを作る（NOT_FOUND・SONG_NOT_FOUND など）。
func NotFound(code string) *Error {
	return &Error{Code: code, Kind: KindNotFound}
}

// Conflict はほかの操作とぶつかったエラーを作る（SONG_CONFLICT など）。
func Conflict(code string) *Error {
	return &Error{Code: code, Kind: KindConflict}
}

// TooLarge は本文が大きすぎるエラー（REQUEST_TOO_LARGE）を作る。
func TooLarge() *Error {
	return &Error{Code: CodeRequestTooLarge, Kind: KindTooLarge}
}

// RateLimited は回数の制限を超えたエラー（RATE_LIMITED）を作る。
func RateLimited() *Error {
	return &Error{Code: CodeRateLimited, Kind: KindRateLimited}
}

// RateLimitedFor は、待つ時間付きで回数の制限のエラーを作る。
func RateLimitedFor(wait time.Duration) *Error {
	return &Error{Code: CodeRateLimited, Kind: KindRateLimited, RetryAfter: wait}
}

// Unavailable は一時的に使えないエラーを作る（SERVICE_UNAVAILABLE など）。
func Unavailable(code string) *Error {
	return &Error{Code: code, Kind: KindUnavailable}
}
