// S-18 退会完了。文章だけの画面なので、直接開かれても困らない（04 の 2章）
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "退会しました | 作曲支援アプリ", robots: { index: false } };

export default function Page() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center px-4 py-16 text-center">
      <h1 className="mb-4 text-2xl font-bold">退会しました</h1>
      <p className="mb-8 text-sm">ご利用ありがとうございました。</p>
      <Link href="/" className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover">
        トップへ
      </Link>
    </main>
  );
}
