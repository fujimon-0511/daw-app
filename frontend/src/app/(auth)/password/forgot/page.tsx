// S-09 パスワード再設定の申込み
import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/features/auth";

export const metadata: Metadata = { title: "パスワードの再設定 | 作曲支援アプリ" };

export default function Page() {
  return <ForgotPasswordForm />;
}
