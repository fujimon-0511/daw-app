package auth

import "github.com/fujimon-0511/daw-app/backend/internal/usecase/port"

// 送るメールの文章（14 の 9.2。文章だけのメール）。15 メッセージ一覧は作らず、ここにまとめる。

const mailSubjectPrefix = "【作曲支援アプリ】"

const mailFooter = "\n\n--\n作曲支援アプリ\nこのメールは送信専用です。返信はできません。\n"

func verifyEmailMail(to, link string) port.Mail {
	return port.Mail{
		To:      to,
		Subject: mailSubjectPrefix + "メールアドレスの確認",
		Body: "作曲支援アプリにご登録いただき、ありがとうございます。\n\n" +
			"下のリンクを開いて、メールアドレスの確認を済ませてください（24 時間有効です）。\n" +
			link + "\n\n" +
			"このメールに心当たりがない場合は、何もせずにこのメールを削除してください。" + mailFooter,
	}
}

func resetPasswordMail(to, link string) port.Mail {
	return port.Mail{
		To:      to,
		Subject: mailSubjectPrefix + "パスワードの再設定",
		Body: "パスワードの再設定を受け付けました。\n\n" +
			"下のリンクを開いて、新しいパスワードを決めてください（1 時間有効です）。\n" +
			link + "\n\n" +
			"心当たりがない場合は、このメールを削除してください。何もしなければパスワードは変わりません。" + mailFooter,
	}
}

func googleLoginMail(to, loginURL string) port.Mail {
	return port.Mail{
		To:      to,
		Subject: mailSubjectPrefix + "ログイン方法のご案内",
		Body: "パスワードの再設定を受け付けましたが、このメールアドレスは Google でログインするアカウントのため、パスワードはありません。\n\n" +
			"ログインの画面で「Google でログイン」を選んでください。\n" +
			loginURL + "\n\n" +
			"心当たりがない場合は、このメールを削除してください。" + mailFooter,
	}
}

func passwordChangedMail(to, forgotURL string) port.Mail {
	return port.Mail{
		To:      to,
		Subject: mailSubjectPrefix + "パスワードが変更されました",
		Body: "作曲支援アプリのパスワードが変更されました。安全のため、すべての端末からログアウトしています。\n\n" +
			"心当たりがない場合は、すぐに下のリンクからパスワードを再設定してください。\n" +
			forgotURL + mailFooter,
	}
}
