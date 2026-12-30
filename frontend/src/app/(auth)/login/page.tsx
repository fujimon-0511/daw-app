// S-06 ログイン
import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "@/features/auth";

export const metadata: Metadata = { title: "ログイン | 作曲支援アプリ" };

// 戻り先 ?next= は実行時にしか分からないので、Suspense の中で読む（ビルド時の描画で止まらないように）。検証は features/auth/safeNext.ts
// ?reset=1 はパスワードの再設定（S-10）のあと。お知らせを出す。?error= は Google ログインの失敗（14 の 5.4）
type Params = Promise<{ next?: string | string[]; reset?: string | string[]; error?: string | string[] }>;

async function LoginWithNext({ searchParams }: { searchParams: Params }) {
  const { next, reset, error } = await searchParams;
  return (
    <LoginForm
      next={typeof next === "string" ? next : undefined}
      reset={reset === "1"}
      error={typeof error === "string" ? error : undefined}
    />
  );
}

export default function Page(props: { searchParams: Params }) {
  return (
    <Suspense>
      <LoginWithNext {...props} />
    </Suspense>
  );
}
