package mail

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"mime"
	"net"
	"net/mail"
	"net/smtp"
	"strconv"
	"strings"
	"time"

	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// DefaultTimeout は、1 通を送るのにかけてよい時間の上限（14 の 9.1：待ち時間の上限 10 秒）。
const DefaultTimeout = 10 * time.Second

// Config は SMTP の設定（環境変数 SMTP_*・MAIL_FROM。16 の 4.1）。
type Config struct {
	Host     string
	Port     int
	Username string // 空ならログインしない（手元の Mailpit）
	Password string // Gmail のアプリパスワード（秘密。ログやエラーに出さない）
	From     string // 送り主（例：作曲支援アプリ <app@example.com>）
	// RequireTLS が true なら、暗号化（STARTTLS）できないサーバーへは送らない（本番）
	RequireTLS bool
	Timeout    time.Duration // 0 なら DefaultTimeout
}

// SMTP は port.Mailer の実装。Go 標準の net/smtp で送る（14 の 9.1）。
type SMTP struct {
	cfg  Config
	from *mail.Address
}

// NewSMTP は SMTP を作る。送り主（From）の形がおかしければエラー。
func NewSMTP(cfg Config) (*SMTP, error) {
	from, err := mail.ParseAddress(cfg.From)
	if err != nil {
		return nil, fmt.Errorf("送り主（MAIL_FROM）の形が正しくありません: %w", err)
	}
	if cfg.Timeout <= 0 {
		cfg.Timeout = DefaultTimeout
	}
	return &SMTP{cfg: cfg, from: from}, nil
}

// Send は 1 通送る。送り先へつながらない・断られたときはエラー（どうするかは usecase が決める）。
func (s *SMTP) Send(ctx context.Context, m port.Mail) error {
	to, err := checkRecipient(m.To)
	if err != nil {
		return err
	}
	if strings.ContainsAny(m.Subject, "\r\n") {
		return errors.New("件名に改行は入れられません")
	}
	msg, err := s.build(to, m, time.Now())
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(ctx, s.cfg.Timeout)
	defer cancel()
	addr := net.JoinHostPort(s.cfg.Host, strconv.Itoa(s.cfg.Port))
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", addr)
	if err != nil {
		return fmt.Errorf("SMTP サーバーにつながらない: %w", err)
	}
	deadline, _ := ctx.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		_ = conn.Close()
		return fmt.Errorf("SMTP の待ち時間の設定: %w", err)
	}
	c, err := smtp.NewClient(conn, s.cfg.Host)
	if err != nil {
		_ = conn.Close()
		return fmt.Errorf("SMTP の挨拶: %w", err)
	}
	defer func() { _ = c.Close() }()

	if ok, _ := c.Extension("STARTTLS"); ok {
		if err := c.StartTLS(&tls.Config{ServerName: s.cfg.Host, MinVersion: tls.VersionTLS12}); err != nil {
			return fmt.Errorf("SMTP の STARTTLS: %w", err)
		}
	} else if s.cfg.RequireTLS {
		return errors.New("SMTP サーバーが STARTTLS（暗号化）に対応していないので送りません")
	}
	if s.cfg.Username != "" {
		if err := c.Auth(smtp.PlainAuth("", s.cfg.Username, s.cfg.Password, s.cfg.Host)); err != nil {
			return fmt.Errorf("SMTP のログイン: %w", err)
		}
	}
	if err := c.Mail(s.from.Address); err != nil {
		return fmt.Errorf("SMTP の MAIL: %w", err)
	}
	if err := c.Rcpt(to); err != nil {
		return fmt.Errorf("SMTP の RCPT: %w", err)
	}
	w, err := c.Data()
	if err != nil {
		return fmt.Errorf("SMTP の DATA: %w", err)
	}
	if _, err := w.Write(msg); err != nil {
		_ = w.Close()
		return fmt.Errorf("SMTP の本文: %w", err)
	}
	if err := w.Close(); err != nil {
		return fmt.Errorf("SMTP の本文の終わり: %w", err)
	}
	// 本文は受け取られているので、終わりの挨拶（QUIT）の失敗は送れなかったことにしない
	_ = c.Quit()
	return nil
}

// checkRecipient は、宛先が「アドレス 1 つだけ」の形かを確かめる（改行でヘッダーを足されるのを防ぐ）。
func checkRecipient(to string) (string, error) {
	if strings.ContainsAny(to, "\r\n") {
		return "", errors.New("宛先に改行は入れられません")
	}
	addr, err := mail.ParseAddress(to)
	if err != nil || addr.Address != to {
		return "", errors.New("宛先がメールアドレスの形ではありません")
	}
	return addr.Address, nil
}

// build はメールの中身（ヘッダーと本文）を作る。日本語が化けないよう、件名は MIME（B）、本文は UTF-8 の base64 にする。
func (s *SMTP) build(to string, m port.Mail, now time.Time) ([]byte, error) {
	id := make([]byte, 16)
	if _, err := rand.Read(id); err != nil {
		return nil, fmt.Errorf("Message-ID の作成: %w", err)
	}
	domain := s.from.Address[strings.LastIndex(s.from.Address, "@")+1:]

	var b strings.Builder
	header := func(k, v string) { b.WriteString(k + ": " + v + "\r\n") }
	header("From", s.from.String())
	header("To", to)
	header("Subject", mime.BEncoding.Encode("UTF-8", m.Subject))
	header("Date", now.Format(time.RFC1123Z))
	header("Message-ID", "<"+hex.EncodeToString(id)+"@"+domain+">")
	header("MIME-Version", "1.0")
	header("Content-Type", "text/plain; charset=UTF-8")
	header("Content-Transfer-Encoding", "base64")
	b.WriteString("\r\n")

	body := strings.ReplaceAll(strings.ReplaceAll(m.Body, "\r\n", "\n"), "\n", "\r\n")
	enc := base64.StdEncoding.EncodeToString([]byte(body))
	// 1 行は 76 文字まで（RFC 2045）
	for len(enc) > 76 {
		b.WriteString(enc[:76] + "\r\n")
		enc = enc[76:]
	}
	b.WriteString(enc + "\r\n")
	return []byte(b.String()), nil
}
