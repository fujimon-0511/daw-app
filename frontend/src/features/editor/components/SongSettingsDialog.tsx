"use client";

// D-04 曲の設定（06 の 7.4、#13）。S1 はキー・テンポ・小節数だけ（曲名・説明は S2）。拍子は 4/4 固定。
// 小節数を減らして、はみ出す音符があるときは、確かめてから変える（08 の 4章）
import { useState } from "react";
import {
  BARS_RANGE,
  countOverflowNotes,
  isValidTempo,
  TEMPO_RANGE,
  type Mode,
  type Tonic,
} from "@/lib/song";
import { useEditorStore } from "../store/EditorStoreProvider";
import { dangerButton, dialogButton, Modal, primaryButton } from "./Modal";
import { KeySelects, parseTempo } from "@/components/songSettingsFields";

const BAR_OPTIONS = Array.from(
  { length: BARS_RANGE.max - BARS_RANGE.min + 1 },
  (_, i) => BARS_RANGE.min + i,
);

const field = "h-10 rounded-lg border border-control bg-surface px-2 py-1";

export function SongSettingsDialog({ onClose }: { onClose: () => void }) {
  const song = useEditorStore((s) => s.song);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const [tonic, setTonic] = useState<Tonic>(song.key.tonic);
  const [mode, setMode] = useState<Mode>(song.key.mode);
  const [tempoText, setTempoText] = useState(String(song.tempo));
  const [bars, setBars] = useState(song.bars);
  /** はみ出す音符の確認を出しているときの数 */
  const [overflow, setOverflow] = useState<{ removed: number; shortened: number } | null>(null);

  const tempo = parseTempo(tempoText);
  const tempoOk = tempo !== null && isValidTempo(tempo);

  const apply = () => {
    if (tempo === null) return;
    updateSettings({ tempo, key: { tonic, mode }, bars });
    onClose();
  };

  const decide = () => {
    if (!tempoOk) return;
    if (bars < song.bars) {
      const counts = countOverflowNotes(song, bars);
      if (counts.removed + counts.shortened > 0) {
        setOverflow(counts);
        return;
      }
    }
    apply();
  };

  if (overflow) {
    // 確認の「やめる」は何も変えずに D-04 に戻る。
    // key を変えて Modal を作り直し、フォーカスを新しい中身に移す（#34）
    return (
      <Modal
        key="confirm"
        title="小節数を減らします"
        size="small"
        onClose={() => setOverflow(null)}
        footer={
          <>
            <button type="button" className={dialogButton} onClick={() => setOverflow(null)}>
              やめる
            </button>
            <button type="button" className={dangerButton} onClick={apply}>
              OK
            </button>
          </>
        }
      >
        {overflow.removed > 0 && <p>{overflow.removed}個の音符が消えます。</p>}
        {overflow.shortened > 0 && <p>{overflow.shortened}個の音符は、曲の終わりで短くなります。</p>}
        <p className="mt-2">よろしいですか？</p>
      </Modal>
    );
  }

  return (
    <Modal
      key="settings"
      title="曲の設定"
      onClose={onClose}
      footer={
        <>
          <button type="button" className={dialogButton} onClick={onClose}>
            やめる
          </button>
          <button type="button" className={primaryButton} disabled={!tempoOk} onClick={decide}>
            決定
          </button>
        </>
      }
    >
      <form
        className="grid grid-cols-[5rem_1fr] items-center gap-x-2 gap-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          decide();
        }}
      >
        <span>キー</span>
        <span className="flex gap-2">
          <KeySelects
            tonic={tonic}
            mode={mode}
            className={field}
            onChange={(key) => {
              setTonic(key.tonic);
              setMode(key.mode);
            }}
          />
        </span>
        <label htmlFor="song-settings-tempo">テンポ</label>
        <span className="flex items-center gap-1">
          <input
            id="song-settings-tempo"
            type="number"
            inputMode="numeric"
            min={TEMPO_RANGE.min}
            max={TEMPO_RANGE.max}
            step={1}
            value={tempoText}
            aria-invalid={!tempoOk}
            className={`${field} w-20`}
            onChange={(e) => setTempoText(e.target.value)}
          />
          BPM
        </span>
        {!tempoOk && (
          <p role="alert" className="col-start-2 text-xs text-danger-ink">
            テンポは {TEMPO_RANGE.min}〜{TEMPO_RANGE.max} の整数で入れてください
          </p>
        )}
        <label htmlFor="song-settings-bars">小節数</label>
        <span className="flex items-center gap-1">
          <select
            id="song-settings-bars"
            value={bars}
            className={field}
            onChange={(e) => setBars(Number(e.target.value))}
          >
            {BAR_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          （{BARS_RANGE.min}〜{BARS_RANGE.max}）・4/4 拍子
        </span>
        {bars < song.bars && (
          <p className="col-start-2 text-xs text-ink-sub">※ 減らすと、はみ出た音符は消えます</p>
        )}
        {/* Enter で決定できるように（見えないボタン） */}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
