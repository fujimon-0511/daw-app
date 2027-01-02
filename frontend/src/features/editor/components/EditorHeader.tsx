// S-03 の小さな専用ヘッダー（06 の 3.4・5.1 の ①）。高さ 44px
import Link from "next/link";
import { SaveIndicator } from "../save/SaveIndicator";
import { MY_PAGE_HREF } from "./links";

const smallButton =
  "rounded-lg border border-control bg-surface px-2.5 py-1 text-sm hover:bg-hover disabled:cursor-not-allowed disabled:border-line disabled:bg-disabled disabled:text-ink-sub";

export function EditorHeader({ title }: { title: string }) {
  return (
    <header className="flex h-11 shrink-0 items-center gap-3 border-b border-line bg-surface px-2.5">
      <Link href={MY_PAGE_HREF} className={smallButton}>
        ← マイページ
      </Link>
      {/* 押すと D-04 曲の設定（#13） */}
      <h1 className="text-base font-bold">{title}</h1>
      {/* 保存の状態と保存ボタン（3.4）。保存の用意が無いお試しでは「保存しません」 */}
      <SaveIndicator buttonClassName={smallButton} />
      <div className="ml-auto flex gap-2">
        {/* D-03・D-07・D-08 は後のスプリントで作る */}
        <button type="button" className={smallButton} disabled>
          公開設定
        </button>
        <button type="button" className={smallButton} disabled>
          書き出し
        </button>
        <button type="button" className={smallButton} aria-label="ショートカット一覧" disabled>
          ?
        </button>
      </div>
    </header>
  );
}
