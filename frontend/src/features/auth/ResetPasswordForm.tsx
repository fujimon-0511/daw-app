"use client";
// S-10 新しいパスワードの設定（06 の 8.5、14 の 6.3）。メールのリンク（?token=）から開く。
// トークンは開いたらすぐ URL から消す（リファラーを送らない設定は page.tsx）。正しいかは「設定する」を押したときに確かめる。
// 設定できたら、すべての端末がログアウトされるので、ログインの画面へ（お知らせ付き）
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/Button";
import { ApiError } from "@/lib/api/client";
import { resetPassword } from "./authApi";
import { AuthCard, FormMessage, TextField } from "./fields";
import { toFormError } from "./messages";

const textBytes = (s: string) => new TextEncoder().encode(s).length;

type Errors = { message: string; password?: string; confirm?: string };

function validate(password: string, confirm: string): Errors {
  const errors: Errors = { message: "" };
  if ([...password].length < 8) errors.password = "パスワードは 8 文字以上にしてください";
  else if (textBytes(password) > 72) errors.password = "パスワードが長すぎます（72 バイトまで。日本語は 1 文字 3 バイト）";
  else if (password !== confirm) errors.confirm = "同じパスワードを 2 回入力してください";
  return errors;
}

/** URL からトークンを取り出して消す */
function takeTokenFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token");
  if (token !== null) {
    params.delete("token");
    const rest = params.toString();
    window.history.replaceState(window.history.state, "", window.location.pathname + (rest ? `?${rest}` : ""));
  }
  return token || null;
}

export function ResetPasswordForm() {
  const router = useRouter();
  // undefined：まだ URL を読んでいない、null：トークンが無い
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Errors>({ message: "" });
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // 開発モードの二重実行では、2 回目は URL にもうトークンが無いので、1 回目に読んだ値を残す
    const t = takeTokenFromUrl();
    // URL（ブラウザだけが知っている値）を読んで表示を決める
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToken((prev) => prev ?? t);
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy || !token) return;
    const found = validate(password, confirm);
    if (found.password || found.confirm) {
      setErrors(found);
      return;
    }
    setBusy(true);
    setErrors({ message: "" });
    try {
      await resetPassword(token, password);
      router.replace("/login?reset=1");
    } catch (err) {
      if (err instanceof ApiError && err.code === "EMAIL_TOKEN_INVALID") {
        setExpired(true);
      } else {
        const fe = toFormError(err);
        setErrors({ message: fe.message, password: fe.fields.password });
      }
      setBusy(false);
    }
  }

  if (token === undefined) return <AuthCard title="新しいパスワード">{null}</AuthCard>;

  if (token === null || expired) {
    return (
      <AuthCard title="新しいパスワード">
        <p className="mb-4">
          {expired
            ? "リンクの期限が切れています（または、すでに使われています）。"
            : "リンクが正しくありません。メールのリンクをもう一度開くか、申し込み直してください。"}
        </p>
        <Link href="/password/forgot" className="text-link underline">
          もう一度申し込む
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="新しいパスワード">
      <form onSubmit={onSubmit} noValidate>
        <FormMessage message={errors.message} />
        <TextField
          label="新しいパスワード"
          type="password"
          value={password}
          onChange={setPassword}
          error={errors.password}
          hint="8文字以上"
          autoComplete="new-password"
        />
        <TextField
          label="新しいパスワード（もう一度）"
          type="password"
          value={confirm}
          onChange={setConfirm}
          error={errors.confirm}
          autoComplete="new-password"
        />
        <Button type="submit" disabled={busy} className="w-full">
          設定する
        </Button>
      </form>
    </AuthCard>
  );
}
