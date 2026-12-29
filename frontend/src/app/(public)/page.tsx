// S-01 トップの仮の版。中身は S-01 の Issue で作る。
import Link from "next/link";

export default function TopPage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-6 py-16">
      <h1 className="text-2xl font-semibold">作曲支援アプリ</h1>
      <p className="text-zinc-600">準備中です。</p>
      {/* ログイン画面（#59）ができたら、ログインの有無でボタンを出し分ける */}
      <Link href="/songs" className="text-blue-700 underline">
        マイページ（曲の一覧）を開く
      </Link>
    </main>
  );
}
