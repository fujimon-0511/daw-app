"use client";
// S-02 マイページの仮の中身（#63 で曲の一覧に作り替える）
import { useMe } from "@/lib/guards";

export function SongsPlaceholder() {
  const me = useMe();
  return (
    <main className="mx-auto max-w-3xl p-8">
      <h1 className="text-xl font-bold">マイページ</h1>
      <p className="mt-4">{me.displayName} さん、ようこそ。曲の一覧はこれから作ります。</p>
    </main>
  );
}
