// 共通のフッター（06 の 3.3）：利用規約・プライバシーポリシーへのリンク。S-03 編集画面以外のすべてに出す（04 の 4章）
import Link from "next/link";
import { CopyrightYears } from "./CopyrightYears";

export function SiteFooter() {
  return (
    <footer className="border-t border-line bg-surface px-6 py-6 text-center text-sm text-ink-sub">
      <nav aria-label="規約" className="flex justify-center gap-2">
        <Link href="/terms" className="text-link underline">
          利用規約
        </Link>
        <span aria-hidden>・</span>
        <Link href="/privacy" className="text-link underline">
          プライバシーポリシー
        </Link>
      </nav>
      <p className="mt-2">© <CopyrightYears /> 作曲支援アプリ</p>
    </footer>
  );
}
