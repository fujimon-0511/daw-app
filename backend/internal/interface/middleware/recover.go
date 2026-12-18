package middleware

import (
	echomw "github.com/labstack/echo/v5/middleware"
)

// RecoverConfig は復旧（panic しても 500 を返してサーバーを止めない）の設定。
// ログが長くなりすぎないよう、スタックは panic した処理の分だけ残す。
func RecoverConfig() echomw.RecoverConfig {
	return echomw.RecoverConfig{DisableStackAll: true}
}
