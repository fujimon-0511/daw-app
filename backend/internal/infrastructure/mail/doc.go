// Package mail は、メール送信（本番は Gmail の SMTP、手元は Mailpit。14 の 9章）。
//
// port.Mailer を実装する。送り方を替える（Resend などのサービスにする）ときは、このパッケージの中だけを直す。
package mail
