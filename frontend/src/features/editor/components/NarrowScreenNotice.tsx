// 幅 1024px 未満のときの表示（06 の 6.3）。ピアノロールは描かず、再生だけできる
// 「この曲を聴く」は #12、「公開ページを開く」は公開中のときだけ（S2 以降）
import Link from "next/link";
import { MY_PAGE_HREF } from "./links";

export function NarrowScreenNotice({ title }: { title: string }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-11 items-center border-b border-line bg-surface px-2.5">
        <Link href={MY_PAGE_HREF} className="text-sm">
          ← マイページ
        </Link>
      </header>
      <main className="flex flex-1 flex-col items-center gap-6 px-6 py-10 text-center">
        <h1 className="text-lg font-bold">{title}</h1>
        <p>
          編集はパソコンで行ってください
          <br />
          <span className="text-sm text-ink-sub">（幅 1024px 以上の画面で使えます）</span>
        </p>
        <button
          type="button"
          className="rounded-lg border border-control bg-surface px-4 py-2 text-sm disabled:cursor-not-allowed disabled:border-line disabled:bg-disabled disabled:text-ink-sub"
          disabled
        >
          この曲を聴く
        </button>
        <Link href={MY_PAGE_HREF} className="text-sm text-link underline">
          マイページへ
        </Link>
      </main>
    </div>
  );
}
