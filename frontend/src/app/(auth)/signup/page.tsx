// S-07 新規登録
import type { Metadata } from "next";
import { Suspense } from "react";
import { SignupForm } from "@/features/auth";

export const metadata: Metadata = { title: "新規登録 | 作曲支援アプリ" };

// 戻り先 ?next= は実行時にしか分からないので、Suspense の中で読む（ビルド時の描画で止まらないように）。検証は features/auth/safeNext.ts
async function SignupWithNext({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  return <SignupForm next={typeof next === "string" ? next : undefined} />;
}

export default function Page(props: { searchParams: Promise<{ next?: string | string[] }> }) {
  return (
    <Suspense>
      <SignupWithNext {...props} />
    </Suspense>
  );
}
