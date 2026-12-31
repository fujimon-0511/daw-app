package user

import (
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/fujimon-0511/daw-app/backend/internal/domain/apperror"
)

// ログイン・アカウントのエラーコード（11 の 3.1・3.2、13 の 5.3）
const (
	CodeEmailTaken           = "EMAIL_TAKEN"
	CodeEmailUsesGoogle      = "EMAIL_USES_GOOGLE"
	CodeTermsVersionMismatch = "TERMS_VERSION_MISMATCH"
	CodeInvalidCredentials   = "INVALID_CREDENTIALS"
	CodeRefreshInvalid       = "REFRESH_INVALID"
	CodeTermsNotAgreed       = "TERMS_NOT_AGREED"
	CodeEmailNotVerified     = "EMAIL_NOT_VERIFIED"
	// メールのリンクのトークンが、期限切れ・使用済み・見つからない（A-07・A-10。11 の 3.1）
	CodeEmailTokenInvalid = "EMAIL_TOKEN_INVALID"
	// Google ログインの失敗。画面へは /login?error= で渡す（14 の 5.4）
	CodeGoogleAuthFailed       = "GOOGLE_AUTH_FAILED"
	CodeGoogleEmailNotVerified = "GOOGLE_EMAIL_NOT_VERIFIED"
	CodeEmailUsesPassword      = "EMAIL_USES_PASSWORD"
	// 退会の前の本人確認（14 の 5.4・7章）
	CodeReauthRequired = "REAUTH_REQUIRED"
	CodeReauthMismatch = "REAUTH_MISMATCH"
	CodePasswordNotSet = "PASSWORD_NOT_SET"
)

// 入力の決まり（13 の 6章、14 の 6.1、03 の 4.1）
const (
	MaxEmailLength      = 254 // 文字
	MinPasswordChars    = 8   // 文字
	MaxPasswordBytes    = 72  // バイト（bcrypt はこれより後ろを無視する）
	MaxDisplayNameChars = 30  // 文字
)

// UnverifiedGracePeriod を過ぎても確認されていないメールの人は、同じアドレスでの登録で作り直せる（14 の 4.5）。
const UnverifiedGracePeriod = 24 * time.Hour

// ログインのしかた（A-12 の loginMethod）
const (
	LoginMethodPassword = "password"
	LoginMethodGoogle   = "google"
)

// User はアプリを使う人（03 の 4.1 の users）。
type User struct {
	ID              string
	Email           string  // 小文字にそろえたもの
	PasswordHash    *string // メールの人だけ（bcrypt のハッシュ）
	GoogleSub       *string // Google の人だけ
	DisplayName     string
	EmailVerifiedAt *time.Time
	TermsVersion    *string // 同意した規約の版（Google で初めて来て、まだ同意していなければ nil）
	TermsAgreedAt   *time.Time
	CreatedAt       time.Time
}

// HasPassword は、メールとパスワードでログインする人か。
func (u *User) HasPassword() bool { return u.PasswordHash != nil && *u.PasswordHash != "" }

// IsVerified は、メールアドレスの確認が済んでいるか。
func (u *User) IsVerified() bool { return u.EmailVerifiedAt != nil }

// LoginMethod は A-12 の loginMethod。
func (u *User) LoginMethod() string {
	if u.HasPassword() {
		return LoginMethodPassword
	}
	return LoginMethodGoogle
}

// AgreedTo は、今の版（current）の規約に同意しているか。
func (u *User) AgreedTo(current string) bool {
	return u.TermsVersion != nil && *u.TermsVersion == current
}

// StaleUnverified は、確認されないまま 24 時間を過ぎたメールの人か（14 の 4.5。作り直してよい候補）。
func (u *User) StaleUnverified(now time.Time) bool {
	return u.HasPassword() && !u.IsVerified() && now.Sub(u.CreatedAt) > UnverifiedGracePeriod
}

// NormalizeEmail は、前後の空白を取り、小文字にそろえる（13 の 6章、03 の 4.1）。
func NormalizeEmail(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

// NormalizeDisplayName は、前後の空白を取る。
func NormalizeDisplayName(s string) string { return strings.TrimSpace(s) }

// fallbackDisplayName は、Google の名前が使えないときの表示名（14 の 2.2）。
const fallbackDisplayName = "ユーザー"

// DisplayNameFromGoogle は、Google の名前から表示名の初期値を作る（先頭 30 文字。空なら「ユーザー」。14 の 2.2）。
func DisplayNameFromGoogle(name string) string {
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, strings.ToValidUTF8(name, ""))
	name = NormalizeDisplayName(name)
	if r := []rune(name); len(r) > MaxDisplayNameChars {
		name = NormalizeDisplayName(string(r[:MaxDisplayNameChars]))
	}
	if name == "" {
		return fallbackDisplayName
	}
	return name
}

// ValidateRegistration は登録の入力をチェックする。email・displayName はそろえたものを渡す。
// だめなら VALIDATION_ERROR（どの項目がなぜだめかを details に入れる）。
func ValidateRegistration(email, password, displayName string) error {
	var details []apperror.Detail
	details = appendIf(details, "email", emailReason(email))
	details = appendIf(details, "password", passwordReason(password))
	details = appendIf(details, "displayName", displayNameReason(displayName))
	if len(details) > 0 {
		return apperror.Validation(details...)
	}
	return nil
}

// ValidateEmail はメールアドレスだけをチェックする（A-09）。そろえたものを渡す。
func ValidateEmail(email string) error {
	if r := emailReason(email); r != "" {
		return apperror.Validation(apperror.Detail{Field: "email", Reason: r})
	}
	return nil
}

// ValidatePassword はパスワードだけをチェックする（A-10。14 の 6.1）。
func ValidatePassword(password string) error {
	if r := passwordReason(password); r != "" {
		return apperror.Validation(apperror.Detail{Field: "password", Reason: r})
	}
	return nil
}

// ValidateDisplayName は表示名だけをチェックする（A-13）。そろえたものを渡す。
func ValidateDisplayName(displayName string) error {
	if r := displayNameReason(displayName); r != "" {
		return apperror.Validation(apperror.Detail{Field: "displayName", Reason: r})
	}
	return nil
}

func appendIf(details []apperror.Detail, field, reason string) []apperror.Detail {
	if reason == "" {
		return details
	}
	return append(details, apperror.Detail{Field: field, Reason: reason})
}

// emailReason は、`@` を 1 つ含む簡単な形のチェックだけを行う（本当に届くかはメール確認で確かめる）。
func emailReason(email string) string {
	if email == "" {
		return apperror.ReasonRequired
	}
	if utf8.RuneCountInString(email) > MaxEmailLength {
		return apperror.ReasonTooLong
	}
	local, domain, ok := strings.Cut(email, "@")
	if !ok || local == "" || domain == "" || strings.Contains(domain, "@") ||
		strings.IndexFunc(email, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) >= 0 {
		return apperror.ReasonInvalidFormat
	}
	return ""
}

func passwordReason(password string) string {
	switch {
	case password == "":
		return apperror.ReasonRequired
	case len(password) > MaxPasswordBytes:
		return apperror.ReasonTooLong
	case utf8.RuneCountInString(password) < MinPasswordChars:
		return apperror.ReasonTooShort
	case !utf8.ValidString(password):
		return apperror.ReasonInvalidFormat
	}
	return ""
}

func displayNameReason(name string) string {
	switch {
	case name == "":
		return apperror.ReasonRequired
	case utf8.RuneCountInString(name) > MaxDisplayNameChars:
		return apperror.ReasonTooLong
	case !utf8.ValidString(name) || strings.IndexFunc(name, unicode.IsControl) >= 0:
		return apperror.ReasonInvalidFormat
	}
	return ""
}
