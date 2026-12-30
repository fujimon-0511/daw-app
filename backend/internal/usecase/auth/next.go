package auth

import (
	"slices"
	"strings"
	"unicode"
)

// DefaultNext は、戻り先が無い（または使えない）ときの行き先：マイページ（S-02）。
const DefaultNext = "/songs"

// maxNextLength は戻り先の長さの上限（Cookie に入れるので、長すぎるものは捨てる）。
const maxNextLength = 1024

// 戻さない画面（05 の 7章）。画面の frontend/src/features/auth/safeNext.ts と合わせる
var notReturnable = []string{"/login", "/signup", "/terms/agree", "/settings/delete", "/goodbye"}

// SafeNext は、ログイン後の戻り先を確かめる（05 の 7章）。自分のサイトの中のパスだけを使い、
// よそのサイトへ飛ばされないようにする。使えなければ DefaultNext。
func SafeNext(next string) string {
	if len(next) > maxNextLength || !strings.HasPrefix(next, "/") || strings.HasPrefix(next, "//") ||
		strings.Contains(next, `\`) || strings.IndexFunc(next, unicode.IsControl) >= 0 {
		return DefaultNext
	}
	path := next
	if i := strings.IndexAny(path, "?#"); i >= 0 {
		path = path[:i]
	}
	if path == "/api" || strings.HasPrefix(path, "/api/") || slices.Contains(notReturnable, path) {
		return DefaultNext
	}
	return next
}
