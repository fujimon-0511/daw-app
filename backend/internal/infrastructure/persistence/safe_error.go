package persistence

import (
	"context"
	"database/sql/driver"
	"errors"
	"fmt"
	"net"
	"strings"
	"syscall"

	"github.com/golang-migrate/migrate/v4"
	"github.com/golang-migrate/migrate/v4/database"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/stdlib"
)

// pgx のエラーの文には、接続先（ホスト名・利用者名・DB の名前）が入る。公開リポジトリの Actions のログは
// 誰でも見られるので、文はそのまま使わず、原因の種類だけに言い換える（13 の 8.1）。

// errBadDSN は、DATABASE_URL の形がおかしいとき。元のエラーは URL を丸ごと持っているので、包まずに捨てる。
var errBadDSN = errors.New("DATABASE_URL の形が正しくありません（postgres:// で始まるか、余分な引用符や空白が無いか、" +
	"ポート・sslmode の値、パスワードの記号を % の形に変えたかを確かめてください）")

// newConnector は、DATABASE_URL から接続を作る部品を用意する。つなぐのに失敗したときのエラーには、接続先を入れない。
func newConnector(dsn string) (driver.Connector, error) {
	cfg, err := pgx.ParseConfig(dsn)
	if err != nil {
		return nil, errBadDSN
	}
	return safeConnector{stdlib.GetConnector(*cfg)}, nil
}

type safeConnector struct{ driver.Connector }

func (c safeConnector) Connect(ctx context.Context) (driver.Conn, error) {
	conn, err := c.Connector.Connect(ctx)
	if err != nil {
		return nil, &connectError{cause: err}
	}
	return conn, nil
}

// connectError は、文に接続先を入れない接続のエラー。errors.Is・As で元の種類は調べられる
// （Unwrap した先の文には接続先が入るので、ログに出さない）。
type connectError struct{ cause error }

func (e *connectError) Error() string {
	return "DB につながりません（" + SafeReason(e.cause) + "）"
}
func (e *connectError) Unwrap() error { return e.cause }

// SafeReason は、DB のエラーの原因を、接続先・利用者名・パスワード・データの中身を入れずに短く表す。
func SafeReason(err error) string {
	var connErr *connectError
	if errors.As(err, &connErr) {
		return SafeReason(connErr.cause)
	}
	// マイグレーションの途中のエラー。database.Error は Unwrap を持たないので、中のエラーを取り出す
	var dbErr database.Error
	var dbErrPtr *database.Error
	switch {
	case errors.As(err, &dbErr):
		return withLine(SafeReason(dbErr.OrigErr), dbErr.Line)
	case errors.As(err, &dbErrPtr):
		return withLine(SafeReason(dbErrPtr.OrigErr), dbErrPtr.Line)
	}

	// deploy.yml は「dirty」の文字を見て、やり直しを止める（#139）
	var dirty migrate.ErrDirty
	if errors.As(err, &dirty) {
		return fmt.Sprintf("前のマイグレーションが途中で失敗しています。dirty、番号 %d。直し方は 16 の 6.6", dirty.Version)
	}
	if errors.Is(err, migrate.ErrLocked) || errors.Is(err, migrate.ErrLockTimeout) {
		return "ほかのマイグレーションが動いています"
	}

	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return "PostgreSQL のエラー " + pgErr.Code + pgHint(pgErr.Code)
	}
	var dnsErr *net.DNSError
	if errors.As(err, &dnsErr) {
		return "ホスト名から IP アドレスを引けない"
	}
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
		return "時間切れ"
	}
	if errors.Is(err, context.Canceled) {
		return "途中で取り消し"
	}
	if errors.Is(err, syscall.ECONNREFUSED) {
		return "接続を断られた"
	}
	// pgx は TLS の失敗を型で区別できないので、文で見分ける（文そのものは出さない）
	if err != nil && strings.Contains(err.Error(), "tls error") {
		return "TLS（暗号化）の失敗"
	}
	return "通信の失敗など"
}

func withLine(reason string, line uint) string {
	if line == 0 {
		return reason
	}
	return fmt.Sprintf("%s、SQL の %d 行目", reason, line)
}

// pgHint は、つなぐときによくある番号の意味。
func pgHint(code string) string {
	switch code {
	case "28P01", "28000":
		return "：利用者名かパスワードが違う"
	case "3D000":
		return "：その名前の DB が無い"
	case "53300":
		return "：接続の数が上限"
	default:
		return ""
	}
}
