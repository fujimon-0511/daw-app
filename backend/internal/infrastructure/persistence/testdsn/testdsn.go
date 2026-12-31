// Package testdsn は、テストのつなぎ先（TEST_DATABASE_URL）を確かめる（テストからだけ使う）。
// テストは表を消したり空にしたりするので、間違って本番などの DB につながらないようにする（#96）。
package testdsn

import "net/url"

// NotLocalMessage は、IsLocal が false のときに出す文。
const NotLocalMessage = "TEST_DATABASE_URL は自分のパソコンの DB（localhost）だけにしてください。テストは表を消します"

// IsLocal は、つなぎ先が自分のパソコンの DB か（CI も localhost）。?host= で別の所を指すものは断る。
func IsLocal(dsn string) bool {
	u, err := url.Parse(dsn)
	if err != nil || u.Query().Has("host") || u.Query().Has("hostaddr") {
		return false
	}
	switch u.Hostname() {
	case "localhost", "127.0.0.1", "::1":
		return true
	}
	return false
}
