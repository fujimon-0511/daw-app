"use client";

// パート一覧（06 の 5.1 の ③）。幅 190px。
// 押して切りかえる・M・S・音量を動かすのは #11 と #12 でつなぐ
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
  "rounded border border-zinc-300 px-1.5 text-xs leading-5 disabled:cursor-not-allowed";

export function PartList() {
  const tracks = useEditorStore((s) => s.song.tracks);
  const selectedPart = useEditorStore((s) => s.selectedPart);

  return (
    <aside
      aria-label="パート一覧"
      className="flex w-[190px] shrink-0 flex-col gap-2 border-r border-zinc-200 bg-zinc-50 p-2"
    >
      <p className="text-xs text-zinc-600">パート（押して切りかえ）</p>
      <ul className="flex flex-col gap-2">
        {tracks.map((track) => {
          const selected = track.part === selectedPart;
          const label = getPartDefinition(track.part).label;
          return (
            <li
              key={track.part}
              aria-current={selected ? "true" : undefined}
              className={`rounded border bg-white p-1.5 ${selected ? "border-2 border-blue-600" : "border-zinc-200"}`}
            >
              <div className="flex items-center gap-1.5 text-sm">
                <span
                  className="size-2.5 rounded-full"
                  style={{ background: PART_COLORS[track.part] }}
                  aria-hidden
                />
                <span className={`flex-1 ${selected ? "font-bold" : ""}`}>{label}</span>
                <button
                  type="button"
                  className={msButton}
                  aria-label={`${label}を消音`}
                  aria-pressed={track.muted}
                  disabled
                >
                  M
                </button>
                <button
                  type="button"
                  className={msButton}
                  aria-label={`${label}だけ鳴らす`}
                  disabled
                >
                  S
                </button>
              </div>
              <div className="mt-1.5 h-1 rounded bg-zinc-200" aria-label={`${label}の音量`}>
                <div
                  className="h-1 rounded bg-zinc-500"
                  style={{ width: `${track.volume * 100}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex flex-col gap-1 text-xs text-zinc-600">
        <label className="flex items-center gap-1">
          <input type="checkbox" defaultChecked disabled />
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
