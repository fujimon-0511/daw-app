// S-13 利用規約への同意
import type { Metadata } from "next";
import { Suspense } from "react";
import { TermsAgreeForm } from "@/features/auth";

export const metadata: Metadata = { title: "利用規約への同意 | 作曲支援アプリ" };

// 戻り先 ?next= は実行時にしか分からないので、Suspense の中で読む（ビルド時の描画で止まらないように）。検証は features/auth/safeNext.ts
async function AgreeWithNext({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  return <TermsAgreeForm next={typeof next === "string" ? next : undefined} />;
}

export default function Page(props: { searchParams: Promise<{ next?: string | string[] }> }) {
  return (
    <Suspense>
      <AgreeWithNext {...props} />
    </Suspense>
  );
}
