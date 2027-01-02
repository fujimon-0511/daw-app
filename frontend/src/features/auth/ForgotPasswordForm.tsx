"use client";
// S-09 パスワード再設定の申込み（06 の 8.4、14 の 6.3）。
// どのアドレスが登録されているかを知られないよう、登録があってもなくても同じ「送りました」を出す
import Link from "next/link";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/Button";
import { forgotPassword } from "./authApi";
import { AuthCard, FormMessage, TextField } from "./fields";
import { type FormError, toFormError } from "./messages";

export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<FormError>({ message: "", fields: {} });
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!email.trim()) {
      setError({ message: "", fields: { email: "メールアドレスを入力してください" } });
      return;
    }
    setBusy(true);
    setError({ message: "", fields: {} });
    try {
      await forgotPassword(email.trim());
      setSent(true);
    } catch (err) {
      setError(toFormError(err));
    } finally {
      setBusy(false);
    }
  }

  const backToLogin = (
    <p className="mt-4 text-sm">
      <Link href="/login" className="text-link underline">
        ログインへ戻る
      </Link>
    </p>
  );

  if (sent) {
    return (
      <AuthCard title="メールを送りました">
        <p className="mb-2">
          入力したメールアドレスが登録されていれば、パスワード再設定のメールを送りました（リンクは 1 時間有効です）。
        </p>
        <p className="text-sm text-ink-sub">メールが届かないときは、迷惑メールフォルダも見てください。</p>
        {backToLogin}
      </AuthCard>
    );
  }

  return (
    <AuthCard title="パスワードの再設定">
      <form onSubmit={onSubmit} noValidate>
        <FormMessage message={error.message} />
        <TextField
          label="登録したメールアドレス"
          type="email"
          value={email}
          onChange={setEmail}
          error={error.fields.email}
          autoComplete="email"
        />
        <Button type="submit" disabled={busy} className="w-full">
          {busy ? "送っています…" : "再設定のメールを送る"}
        </Button>
      </form>
      {backToLogin}
    </AuthCard>
  );
}
