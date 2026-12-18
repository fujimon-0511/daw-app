// S-01 トップの仮の版。中身は S-01 の Issue で作る。
import Link from "next/link";

export default function TopPage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-6 py-16">
      <h1 className="text-2xl font-semibold">作曲支援アプリ</h1>
      <p className="text-zinc-600">準備中です。</p>
      {/* S1 の仮の入口（ログイン・保存なし）。S2 でマイページからの入口に変える */}
      <Link href="/editor" className="text-blue-700 underline">
        編集画面を試す（保存はされません）
      </Link>
    </main>
  );
}
