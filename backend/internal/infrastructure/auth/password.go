package auth

import (
	"fmt"

	"golang.org/x/crypto/bcrypt"
)

// DefaultBcryptCost は bcrypt の強さ（14 の 6.1）。Cloud Run で 1 回が重すぎれば 10〜11 に下げる。
const DefaultBcryptCost = 12

// Bcrypt はパスワードのハッシュ化（N-01）。port.PasswordHasher を満たす。
type Bcrypt struct {
	cost  int
	dummy []byte // アカウントが無いときに比べるダミーのハッシュ（同じ強さ）
}

// NewBcrypt は Bcrypt を作る。起動のときに 1 回だけダミーのハッシュを作る。
func NewBcrypt(cost int) *Bcrypt {
	dummy, err := bcrypt.GenerateFromPassword([]byte("dummy-password-for-timing"), cost)
	if err != nil {
		// cost が範囲外のときだけ起きる（コードの定数の間違い）
		panic(fmt.Sprintf("bcrypt の準備に失敗: %v", err))
	}
	return &Bcrypt{cost: cost, dummy: dummy}
}

// Hash はパスワードをハッシュにする（毎回違うソルトが入る）。
func (b *Bcrypt) Hash(password string) (string, error) {
	h, err := bcrypt.GenerateFromPassword([]byte(password), b.cost)
	if err != nil {
		return "", fmt.Errorf("bcrypt: %w", err)
	}
	return string(h), nil
}

// Compare は、パスワードがハッシュと合うか（比べるのにかかる時間は中身によらない）。
func (b *Bcrypt) Compare(hash, password string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) == nil
}

// DummyCompare は、アカウントが無いときに、あるときと同じだけ時間をかける（14 の 6.1）。
func (b *Bcrypt) DummyCompare(password string) {
	_ = bcrypt.CompareHashAndPassword(b.dummy, []byte(password))
}
