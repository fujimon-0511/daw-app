// S-08 メール確認（ログイン中でも S-02 へ移さない。05 の 4.7）
import type { Metadata } from "next";
import { VerifyEmailScreen } from "@/features/auth";

// URL にトークンが付くので、リファラーを送らない（13 の 9章、04 の 2.2）
export const metadata: Metadata = { title: "メールアドレスの確認 | 作曲支援アプリ", referrer: "no-referrer" };

export default function Page() {
  return <VerifyEmailScreen />;
}
