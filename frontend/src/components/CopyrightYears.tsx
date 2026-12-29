"use client";
// フッターの年。静的に作られるページでもブラウザ側で「今年」を出すため Client Component にしている

const START_YEAR = 2026;

/** 著作権表示の年。始めた年だけなら 1 つ、翌年以降は「始めた年–今年」 */
export function copyrightYears(currentYear: number): string {
  return currentYear > START_YEAR ? `${START_YEAR}–${currentYear}` : String(START_YEAR);
}

export function CopyrightYears() {
  // 最初の表示はビルド時の年。ブラウザ側で今年と食い違っても警告は出さない
  return <span suppressHydrationWarning>{copyrightYears(new Date().getFullYear())}</span>;
}
