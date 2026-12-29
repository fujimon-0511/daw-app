"use client";
// フッターの年。静的に作られるページでもブラウザ側で「今年」を出すため Client Component にしている
import { useEffect, useState } from "react";

const START_YEAR = 2026;

/** 著作権表示の年。始めた年だけなら 1 つ、翌年以降は「始めた年–今年」 */
export function copyrightYears(currentYear: number): string {
  return currentYear > START_YEAR ? `${START_YEAR}–${currentYear}` : String(START_YEAR);
}

export function CopyrightYears() {
  // 最初は固定の年（描画中に new Date() を使うと next build が止まるため）。表示後に今年へ置き換える
  const [year, setYear] = useState(START_YEAR);
  useEffect(() => {
    // 現在時刻は外の値なので、表示のあとで状態に入れる
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setYear(new Date().getFullYear());
  }, []);
  return <span>{copyrightYears(year)}</span>;
}
