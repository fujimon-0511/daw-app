"use client";

// パート一覧（06 の 5.1 の ③）。幅 190px。
// 押してパートを切りかえる。M・S・音量は状態を変える（音に反映するのは再生の #12）
import { getPartDefinition, type Part } from "@/lib/song";
import { useEditorStore } from "../store/EditorStoreProvider";

/** パートの色（06 の 1章：メロディ 青、コード 紫、ベース 緑、ドラム 黄土） */
export const PART_COLORS: Record<Part, string> = {
  melody: "#0969da",
  chord: "#8250df",
  bass: "#1a7f37",
  drums: "#bf8700",
};

const msButton =
  "rounded-lg border border-control bg-surface px-1.5 text-xs leading-5 disabled:cursor-not-allowed aria-pressed:border-brand aria-pressed:bg-brand-soft aria-pressed:font-bold aria-pressed:shadow-[inset_0_0_0_1px_var(--color-brand)]";

export function PartList() {
  const tracks = useEditorStore((s) => s.song.tracks);
  const selectedPart = useEditorStore((s) => s.selectedPart);
  const soloPart = useEditorStore((s) => s.soloPart);
  const showOtherParts = useEditorStore((s) => s.showOtherParts);
  const selectPart = useEditorStore((s) => s.selectPart);
  const setMuted = useEditorStore((s) => s.setMuted);
  const setVolume = useEditorStore((s) => s.setVolume);
  const toggleSolo = useEditorStore((s) => s.toggleSolo);
  const setShowOtherParts = useEditorStore((s) => s.setShowOtherParts);

  return (
    <aside
      aria-label="パート一覧"
      className="flex w-[190px] shrink-0 flex-col gap-2 border-r border-line bg-surface p-2"
    >
      <p className="text-xs text-ink-sub">パート（押して切りかえ）</p>
      <ul className="flex flex-col gap-2">
        {tracks.map((track) => {
          const selected = track.part === selectedPart;
          const label = getPartDefinition(track.part).label;
          const solo = soloPart === track.part;
          return (
            <li
              key={track.part}
              aria-current={selected ? "true" : undefined}
              className={`rounded-xl border p-1.5 ${selected ? "border-2 border-brand bg-brand-soft" : "border-line bg-surface"}`}
            >
              <div className="flex items-center gap-1.5 text-sm">
                <button
                  type="button"
                  className="flex flex-1 items-center gap-1.5 text-left"
                  aria-pressed={selected}
                  onClick={() => selectPart(track.part)}
                >
                  <span
                    className="size-2.5 rounded-full"
                    style={{ background: PART_COLORS[track.part] }}
                    aria-hidden
                  />
                  <span className={selected ? "font-bold" : ""}>{label}</span>
                </button>
                <button
                  type="button"
                  className={`${msButton} ${track.muted ? "aria-pressed:border-ink! aria-pressed:bg-ink! aria-pressed:text-white! aria-pressed:shadow-none!" : ""}`}
                  aria-label={`${label}を消音`}
                  aria-pressed={track.muted}
                  onClick={() => setMuted(track.part, !track.muted)}
                >
                  M
                </button>
                <button
                  type="button"
                  className={`${msButton} ${solo ? "aria-pressed:border-[#8a6100]! aria-pressed:bg-amber-300! aria-pressed:text-ink! aria-pressed:shadow-none!" : ""}`}
                  aria-label={`${label}だけ鳴らす`}
                  aria-pressed={solo}
                  onClick={() => toggleSolo(track.part)}
                >
                  S
                </button>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={Math.round(track.volume * 100)}
                onChange={(e) => setVolume(track.part, Number(e.target.value) / 100)}
                aria-label={`${label}の音量`}
                className="mt-1.5 h-1 w-full cursor-pointer accent-brand"
              />
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex flex-col gap-1 text-xs text-ink-sub">
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={showOtherParts}
            onChange={(e) => setShowOtherParts(e.target.checked)}
          />
          他のパートを薄く表示
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" defaultChecked disabled />
          キーに合わない音を色分け
        </label>
      </div>
    </aside>
  );
}
