// 共通のフッター（06 の 3.3）：利用規約・プライバシーポリシーへのリンク。S-03 編集画面以外のすべてに出す（04 の 4章）
import Link from "next/link";

const START_YEAR = 2026;

/** 著作権表示の年。始めた年だけなら 1 つ、翌年以降は「始めた年–今年」 */
export function copyrightYears(currentYear: number): string {
  return currentYear > START_YEAR ? `${START_YEAR}–${currentYear}` : String(START_YEAR);
}

export function SiteFooter() {
  return (
    <footer className="border-t border-zinc-200 px-6 py-6 text-center text-sm text-zinc-600">
      <nav aria-label="規約" className="flex justify-center gap-2">
        <Link href="/terms" className="underline">
          利用規約
        </Link>
        <span aria-hidden>・</span>
        <Link href="/privacy" className="underline">
          プライバシーポリシー
        </Link>
      </nav>
      <p className="mt-2">© {copyrightYears(new Date().getFullYear())} 作曲支援アプリ</p>
    </footer>
  );
}
