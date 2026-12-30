"use client";

// テンポ・キーの入力欄の部品。ツールバー（06 の 5.1）・D-04（06 の 7.4）・D-01（マイページ）で使う
import { MODES, TONICS, type Mode, type SongKey, type Tonic } from "@/lib/song";

const MODE_LABELS: Record<Mode, string> = { major: "メジャー", minor: "マイナー" };

/** 入力欄の文字をテンポの数にする。数字だけでなければ null（範囲のチェックは isValidTempo） */
export function parseTempo(text: string): number | null {
  const t = text.trim();
  return /^\d+$/.test(t) ? Number(t) : null;
}

type KeySelectsProps = SongKey & { className: string; onChange: (key: SongKey) => void };

/** 主音とメジャー・マイナーの 2 つの選択欄。選べるのは 01 の 4.2 の値だけ */
export function KeySelects({ tonic, mode, className, onChange }: KeySelectsProps) {
  return (
    <>
      <select
        aria-label="キーの主音"
        className={className}
        value={tonic}
        onChange={(e) => onChange({ tonic: e.target.value as Tonic, mode })}
      >
        {TONICS.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
      <select
        aria-label="メジャー・マイナー"
        className={className}
        value={mode}
        onChange={(e) => onChange({ tonic, mode: e.target.value as Mode })}
      >
        {MODES.map((m) => (
          <option key={m} value={m}>
            {MODE_LABELS[m]}
          </option>
        ))}
      </select>
    </>
  );
}
