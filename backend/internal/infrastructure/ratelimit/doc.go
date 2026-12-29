// Package ratelimit は、レート制限の数え方（DB とメモリ。13 の 7章）。
//
//   - DB：ログイン・登録・メール送信など（rate_limits の表、固定ウィンドウ。複数の台で回数を共有する）
//   - Memory：一般の API（台ごと。トークンバケット）
package ratelimit
