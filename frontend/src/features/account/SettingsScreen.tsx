"use client";
// S-11 アカウント設定（06 の 8.6）。RequireLogin の中で使う。
// 今あるのは、ログイン方法の表示と退会への入口。表示名（A-13）・パスワード（A-14）の変更はあとの Issue で足す
import Link from "next/link";
import { useMe } from "@/lib/guards";

export function SettingsScreen() {
  const me = useMe();
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold">アカウント設定</h1>
      <section aria-labelledby="settings-login" className="mb-10 rounded-2xl border border-line bg-surface p-4 text-sm shadow-card">
        <h2 id="settings-login" className="mb-3 font-semibold">
          ログイン
        </h2>
        {me.loginMethod === "google" ? (
          <p>Google アカウントでログインしています</p>
        ) : (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt>ログイン方法</dt>
            <dd>メールアドレス</dd>
            <dt>メールアドレス</dt>
            <dd className="break-all">{me.email}</dd>
          </dl>
        )}
      </section>
      <section aria-labelledby="settings-delete" className="rounded-2xl border border-danger bg-surface p-4 text-sm shadow-card">
        <h2 id="settings-delete" className="mb-3 font-bold text-danger-ink">
          退会
        </h2>
        <p className="mb-3">退会すると、すべての曲が消えます。</p>
        <Link href="/settings/delete" className="text-danger-ink underline">
          退会の手続きへ
        </Link>
      </section>
    </main>
  );
}
