// S-07 新規登録
import type { Metadata } from "next";
import { SignupForm } from "@/features/auth";

export const metadata: Metadata = { title: "新規登録 | 作曲支援アプリ" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  return <SignupForm next={typeof next === "string" ? next : undefined} />;
}
