package port

import "context"

// GoogleAuthRequest は、Google の画面へ出るときに付ける値（14 の 5.1）。
type GoogleAuthRequest struct {
	State    string // 行って帰ってきたのが同じ人か
	Nonce    string // ID トークンの使い回しを防ぐ
	Verifier string // PKCE の元の値（Google へはハッシュだけを送る）
	// ForceLogin は、Google でログイン中でも、もう一度ログインを求める（本人確認のやり直し。14 の 7章）
	ForceLogin bool
}

// GoogleIdentity は、Google から受け取って使う項目。これ以外は使わず、Google のアクセストークンも保存しない。
type GoogleIdentity struct {
	Sub           string
	Email         string
	EmailVerified bool
	Name          string
}

// GoogleProvider は Google とのやりとり（OpenID Connect）。実装は infrastructure/auth。
type GoogleProvider interface {
	// AuthURL は、Google のログイン画面の URL。
	AuthURL(ctx context.Context, req GoogleAuthRequest) (string, error)
	// Exchange は code を ID トークンに取り替え、署名・宛先・期限・nonce を確かめる。
	// エラーにトークンや code を入れない（ログに出るため）。
	Exchange(ctx context.Context, code, verifier, nonce string) (GoogleIdentity, error)
}

// StateSealer は、Cookie に入れる値に署名を付け、読むときに確かめる（14 の 3.2。HMAC-SHA256）。
type StateSealer interface {
	Seal(payload []byte) string
	// Open は署名が合わなければエラー。
	Open(value string) ([]byte, error)
}
