// S-10 新しいパスワードの設定（ログイン中でも S-02 へ移さずトークンを処理する。05 の 4.7）
import type { Metadata } from "next";
import { ResetPasswordForm } from "@/features/auth";

// URL にトークンが付くので、リファラーを送らない（13 の 9章、04 の 2.2）
export const metadata: Metadata = { title: "新しいパスワードの設定 | 作曲支援アプリ", referrer: "no-referrer" };

export default function Page() {
  return <ResetPasswordForm />;
}
