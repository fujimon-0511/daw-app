// Command migrate は DB のマイグレーションを流す（03 の 8章）。
//
//	go run ./cmd/migrate up    まだ流していないものをすべて流す（本番はデプロイの前に Actions から。16 の 6.1）
//	go run ./cmd/migrate down  すべて戻す（テーブルが消える）。APP_ENV=local のときだけ使える
//
// 接続先は環境変数 DATABASE_URL から読む。
package main

import (
	"fmt"
	"os"

	"github.com/fujimon-0511/daw-app/backend/internal/infrastructure/persistence"
)

func main() {
	if err := run(os.Args[1:], os.Getenv); err != nil {
		fmt.Fprintln(os.Stderr, "エラー:", err)
		os.Exit(1)
	}
}

func run(args []string, getenv func(string) string) error {
	if len(args) != 1 {
		return fmt.Errorf("使い方: migrate up | down")
	}
	dsn := getenv("DATABASE_URL")
	if dsn == "" {
		return fmt.Errorf("DATABASE_URL を入れてください")
	}

	switch args[0] {
	case "up":
		if err := persistence.MigrateUp(dsn); err != nil {
			return err
		}
	case "down":
		// 本番のデータを消さないように、APP_ENV=local と明示したときだけ許す
		// （入れ忘れでも本番で通らないように。本番は直す SQL を足して前に進める。16 の 8章）
		if getenv("APP_ENV") != "local" {
			return fmt.Errorf("down は手元（APP_ENV=local）でだけ使えます。本番では使えません")
		}
		if err := persistence.MigrateDown(dsn); err != nil {
			return err
		}
	default:
		return fmt.Errorf("使い方: migrate up | down")
	}
	fmt.Println("マイグレーション", args[0], "：完了")
	return nil
}
