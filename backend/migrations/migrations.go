// Package migrations は、DB のテーブル定義の変更履歴（SQL ファイル）を Go のプログラムに埋め込む。
//
// ファイル名は golang-migrate の決まり（`番号_内容.up.sql` で作る、`.down.sql` で戻す）。中身は設計書 03 の 8章。
// 一度 main に入れたファイルは書き換えず、変えるときは新しい番号のファイルを足す（16 の 6.1）。
package migrations

import "embed"

// FS は、このフォルダの SQL ファイル。
//
//go:embed *.sql
var FS embed.FS
