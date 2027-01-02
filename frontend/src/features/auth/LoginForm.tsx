"use client";
// S-06 ログイン（06 の 8.1）。ログインできたら戻り先（next。同じサイトの中だけ）かマイページへ「置き換え」で移る（05 の 3.1）
// パスワードの再設定（S-10）のあとは reset で開き、新しいパスワードでログインするようお知らせを出す（05 の 4.2）
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/Button";
import { useToast } from "@/components/Toast";
import { login } from "./authApi";
import { AuthCard, FormMessage, GoogleButton, TextField } from "./fields";
import { type FormError, googleErrorMessage, toFormError } from "./messages";
import { safeNext } from "./safeNext";

// Google ログインに失敗すると、error（コード）付きで戻ってくる（14 の 5.4）
export function LoginForm({ next, reset, error: googleError }: { next?: string; reset?: boolean; error?: string }) {
  const router = useRouter();
  const toast = useToast();
  const notified = useRef(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<FormError>({ message: "", fields: {} });
  const [googleMessage, setGoogleMessage] = useState(googleError ? googleErrorMessage(googleError) : "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!reset || notified.current) return;
    notified.current = true;
    toast("すべての端末からログアウトしました。新しいパスワードでログインしてください。");
  }, [reset, toast]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setGoogleMessage("");
    const fields: FormError["fields"] = {};
    if (!email.trim()) fields.email = "メールアドレスを入力してください";
    if (!password) fields.password = "パスワードを入力してください";
    if (Object.keys(fields).length) {
      setError({ message: "", fields });
      return;
    }
    setBusy(true);
    setError({ message: "", fields: {} });
    try {
      await login(email.trim(), password);
      router.replace(safeNext(next));
    } catch (err) {
      setError(toFormError(err));
      setBusy(false);
    }
  }

  // 登録の画面へも戻り先を引き継ぐ
  const signupHref = next ? `/signup?next=${encodeURIComponent(next)}` : "/signup";

  return (
    <AuthCard title="ログイン">
      <FormMessage message={googleMessage} />
      <GoogleButton label="Google でログイン" next={next} />
      <form onSubmit={onSubmit} noValidate>
        <FormMessage message={error.message} />
        <TextField
          label="メールアドレス"
          type="email"
          value={email}
          onChange={setEmail}
          error={error.fields.email}
          autoComplete="email"
        />
        <TextField
          label="パスワード"
          type="password"
          value={password}
          onChange={setPassword}
          error={error.fields.password}
          autoComplete="current-password"
        />
        <p className="-mt-1 mb-3 text-right text-sm">
          <Link href="/password/forgot" className="text-link underline">
            パスワードを忘れた
          </Link>
        </p>
        <Button type="submit" disabled={busy} className="w-full">
          ログイン
        </Button>
      </form>
      <p className="mt-4 text-xs text-ink-sub">Google で登録した方は「Google でログイン」を押してください。</p>
      <p className="mt-2 text-sm">
        はじめての方は{" "}
        <Link href={signupHref} className="text-link underline">
          新規登録
        </Link>
      </p>
    </AuthCard>
  );
}
