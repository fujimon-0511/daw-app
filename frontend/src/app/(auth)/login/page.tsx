// S-06 ログイン。戻り先 ?next= は画面の中で検証する（features/auth/safeNext.ts）
import type { Metadata } from "next";
import { LoginForm } from "@/features/auth";

export const metadata: Metadata = { title: "ログイン | 作曲支援アプリ" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  return <LoginForm next={typeof next === "string" ? next : undefined} />;
}
