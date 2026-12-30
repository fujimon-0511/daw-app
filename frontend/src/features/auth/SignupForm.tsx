"use client";
// S-07 新規登録（06 の 8.2）。規約に同意するまで「登録する」を押せない。登録するとそのままログインした状態になる（14 の 4.1）
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/Button";
import { termsOfService } from "@/features/legal";
import { register } from "./authApi";
import { AuthCard, FormMessage, GoogleButton, TermsLinks, TextField } from "./fields";
import { type FormError, toFormError } from "./messages";

const textBytes = (s: string) => new TextEncoder().encode(s).length;

/** 画面で先に確かめる（Go でも同じ決まりで確かめる。14 の 6.1、11 の A-01） */
function validate(displayName: string, email: string, password: string): FormError["fields"] {
  const fields: FormError["fields"] = {};
  const name = displayName.trim();
  if (!name) fields.displayName = "表示名を入力してください";
  else if ([...name].length > 30) fields.displayName = "表示名は 30 文字までです";
  if (!email.trim()) fields.email = "メールアドレスを入力してください";
  else if (!email.includes("@")) fields.email = "メールアドレスの形が正しくありません";
  if ([...password].length < 8) fields.password = "パスワードは 8 文字以上にしてください";
  else if (textBytes(password) > 72) fields.password = "パスワードが長すぎます（72 バイトまで。日本語は 1 文字 3 バイト）";
  return fields;
}

export function SignupForm({ next }: { next?: string }) {
  const router = useRouter();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<FormError>({ message: "", fields: {} });
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy || !agreed) return;
    const fields = validate(displayName, email, password);
    if (Object.keys(fields).length) {
      setError({ message: "", fields });
      return;
    }
    setBusy(true);
    setError({ message: "", fields: {} });
    try {
      await register({
        email: email.trim(),
        password,
        displayName: displayName.trim(),
        termsVersion: termsOfService.version,
      });
      // 確認メールの画面（S-08。05 の 4.1）へ。戻り先は「先に曲を作り始める」の行き先として引き継ぐ
      router.replace(next ? `/verify-email?next=${encodeURIComponent(next)}` : "/verify-email");
    } catch (err) {
      setError(toFormError(err));
      setBusy(false);
    }
  }

  const loginHref = next ? `/login?next=${encodeURIComponent(next)}` : "/login";

  return (
    <AuthCard title="新規登録">
      <GoogleButton label="Google で登録" />
      <form onSubmit={onSubmit} noValidate>
        <FormMessage message={error.message} />
        <TextField
          label="表示名"
          value={displayName}
          onChange={setDisplayName}
          error={error.fields.displayName}
          autoComplete="nickname"
        />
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
          hint="8文字以上"
          autoComplete="new-password"
        />
        <label className="mb-4 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-1"
            aria-label="利用規約・プライバシーポリシーに同意する"
          />
          <span>
            <TermsLinks />
            に同意する
          </span>
        </label>
        <Button type="submit" disabled={!agreed || busy} className="w-full">
          登録する
        </Button>
      </form>
      <p className="mt-4 text-sm">
        すでに登録済みの方は{" "}
        <Link href={loginHref} className="underline">
          ログイン
        </Link>
      </p>
    </AuthCard>
  );
}
