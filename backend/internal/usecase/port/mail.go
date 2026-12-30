package port

import "context"

// Mail は送る 1 通のメール（文章だけ。HTML にしない。14 の 9.2）。
type Mail struct {
	To      string // 宛先のメールアドレス（1 つ）
	Subject string
	Body    string // 改行は \n でよい（送るときに CRLF にそろえる）
}

// Mailer はメールを送る（14 の 9章）。実装は infrastructure/mail（本番は Gmail の SMTP、手元は Mailpit）。
type Mailer interface {
	// Send は 1 通送る。送れなかったときはエラー（どうするかは呼び出し元が決める）。
	Send(ctx context.Context, m Mail) error
}
