package mail

import (
	"bufio"
	"context"
	"encoding/base64"
	"io"
	"mime"
	"net"
	"net/mail"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fujimon-0511/daw-app/backend/internal/usecase/port"
)

// fakeSMTPServer は、テストのための小さな SMTP サーバー（Mailpit と同じく、暗号化もログインも無し）。
// 受け取った宛先と本文を覚える。
type fakeSMTPServer struct {
	ln   net.Listener
	mu   sync.Mutex
	rcpt []string
	data string
	done chan struct{}
}

func startFakeSMTP(t *testing.T) *fakeSMTPServer {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	s := &fakeSMTPServer{ln: ln, done: make(chan struct{})}
	t.Cleanup(func() { _ = ln.Close() })
	go s.serve()
	return s
}

func (s *fakeSMTPServer) port() int { return s.ln.Addr().(*net.TCPAddr).Port }

func (s *fakeSMTPServer) serve() {
	defer close(s.done)
	conn, err := s.ln.Accept()
	if err != nil {
		return
	}
	defer func() { _ = conn.Close() }()
	r := bufio.NewReader(conn)
	reply := func(line string) { _, _ = io.WriteString(conn, line+"\r\n") }
	reply("220 localhost ESMTP")
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		cmd := strings.ToUpper(strings.TrimSpace(line))
		switch {
		case strings.HasPrefix(cmd, "EHLO"), strings.HasPrefix(cmd, "HELO"):
			reply("250-localhost")
			reply("250 8BITMIME")
		case strings.HasPrefix(cmd, "MAIL FROM"):
			reply("250 OK")
		case strings.HasPrefix(cmd, "RCPT TO"):
			s.mu.Lock()
			s.rcpt = append(s.rcpt, strings.TrimSpace(line[len("RCPT TO:"):]))
			s.mu.Unlock()
			reply("250 OK")
		case cmd == "DATA":
			reply("354 go ahead")
			var b strings.Builder
			for {
				l, err := r.ReadString('\n')
				if err != nil {
					return
				}
				if l == ".\r\n" {
					break
				}
				b.WriteString(l)
			}
			s.mu.Lock()
			s.data = b.String()
			s.mu.Unlock()
			reply("250 OK")
		case cmd == "QUIT":
			reply("221 bye")
			return
		default:
			reply("250 OK")
		}
	}
}

func testConfig(port int) Config {
	return Config{Host: "127.0.0.1", Port: port, From: "作曲支援アプリ <noreply@example.com>", Timeout: 5 * time.Second}
}

// 送ったメールは、日本語の件名・本文が化けずに読める形（件名は MIME で、本文は UTF-8 の base64）
func TestSMTP_Send(t *testing.T) {
	srv := startFakeSMTP(t)
	m, err := NewSMTP(testConfig(srv.port()))
	require.NoError(t, err)

	body := "こんにちは。\n下のリンクを開いてください。\nhttp://localhost:3000/verify-email?token=abc\n" + strings.Repeat("長い行", 40)
	err = m.Send(context.Background(), port.Mail{To: "user@example.com", Subject: "メールアドレスの確認", Body: body})
	require.NoError(t, err)
	<-srv.done

	srv.mu.Lock()
	defer srv.mu.Unlock()
	assert.Equal(t, []string{"<user@example.com>"}, srv.rcpt)

	msg, err := mail.ReadMessage(strings.NewReader(srv.data))
	require.NoError(t, err, srv.data)
	subject, err := new(mime.WordDecoder).DecodeHeader(msg.Header.Get("Subject"))
	require.NoError(t, err)
	assert.Equal(t, "メールアドレスの確認", subject)
	from, err := msg.Header.AddressList("From")
	require.NoError(t, err)
	require.Len(t, from, 1)
	assert.Equal(t, "作曲支援アプリ", from[0].Name)
	assert.Equal(t, "noreply@example.com", from[0].Address)
	assert.Equal(t, "user@example.com", msg.Header.Get("To"))
	assert.Equal(t, "text/plain; charset=UTF-8", msg.Header.Get("Content-Type"))
	assert.Equal(t, "base64", msg.Header.Get("Content-Transfer-Encoding"))
	assert.NotEmpty(t, msg.Header.Get("Date"))
	assert.NotEmpty(t, msg.Header.Get("Message-ID"))

	raw, err := io.ReadAll(msg.Body)
	require.NoError(t, err)
	for _, l := range strings.Split(strings.TrimRight(string(raw), "\r\n"), "\r\n") {
		assert.LessOrEqual(t, len(l), 76, "1 行は 76 文字まで（RFC 2045）")
	}
	decoded, err := base64.StdEncoding.DecodeString(strings.ReplaceAll(string(raw), "\r\n", ""))
	require.NoError(t, err)
	assert.Equal(t, strings.ReplaceAll(body, "\n", "\r\n"), string(decoded), "改行は CRLF にそろえる")
}

// 宛先・件名に改行があれば送らない（ヘッダーを足されるのを防ぐ）
func TestSMTP_RejectsHeaderInjection(t *testing.T) {
	m, err := NewSMTP(testConfig(1))
	require.NoError(t, err)

	for _, in := range []port.Mail{
		{To: "user@example.com\r\nBcc: other@example.com", Subject: "件名", Body: "本文"},
		{To: "user@example.com", Subject: "件名\r\nBcc: other@example.com", Body: "本文"},
		{To: "not-an-address", Subject: "件名", Body: "本文"},
	} {
		err := m.Send(context.Background(), in)
		assert.Error(t, err, "%q", in.To)
	}
}

// 本番（RequireTLS）では、暗号化（STARTTLS）できないサーバーへは送らない
func TestSMTP_RequireTLS(t *testing.T) {
	srv := startFakeSMTP(t)
	cfg := testConfig(srv.port())
	cfg.RequireTLS = true
	m, err := NewSMTP(cfg)
	require.NoError(t, err)

	err = m.Send(context.Background(), port.Mail{To: "user@example.com", Subject: "件名", Body: "本文"})

	require.Error(t, err)
	assert.Contains(t, err.Error(), "STARTTLS")
	srv.mu.Lock()
	defer srv.mu.Unlock()
	assert.Empty(t, srv.rcpt, "宛先を送る前に止める")
}

// つながらないときはエラー（呼び出し元が WARN のログを出す）
func TestSMTP_ConnectionRefused(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	p := ln.Addr().(*net.TCPAddr).Port
	require.NoError(t, ln.Close())
	m, err := NewSMTP(testConfig(p))
	require.NoError(t, err)

	err = m.Send(context.Background(), port.Mail{To: "user@example.com", Subject: "件名", Body: "本文"})

	require.Error(t, err)
	assert.Contains(t, err.Error(), "127.0.0.1:"+strconv.Itoa(p))
}

func TestNewSMTP_BadFrom(t *testing.T) {
	cfg := testConfig(25)
	cfg.From = "壊れた<アドレス"
	_, err := NewSMTP(cfg)
	assert.Error(t, err)
}
