"use client";

// ツールバー（06 の 5.1 の ②）。高さ 44px。
// 再生・停止・ループは #12、テンポ・キー・曲の設定（D-04）は #13、道具の切りかえは #9、元に戻す・やり直しは #14 でつないだ。
// グリッドは S1 では 1/16 固定で、表示だけ。AIメロディ生成（D-09）は S5 までは出さない
import { useState, type ReactNode } from "react";
import { isValidTempo, TEMPO_RANGE } from "@/lib/song";
import { usePlayer } from "../audio/PlayerProvider";
import { isMacPlatform } from "../lib/shortcuts";
import { useUndoShortcuts } from "../lib/useUndoShortcuts";
import type { EditorTool } from "../store/editorStore";
import { useEditorStore } from "../store/EditorStoreProvider";
import { SongSettingsDialog } from "./SongSettingsDialog";
import { KeySelects, parseTempo } from "@/components/songSettingsFields";

const button =
  "rounded border border-zinc-300 bg-white px-2.5 py-1 text-sm whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50";

const TOOLS: { tool: EditorTool; label: string }[] = [
  { tool: "draw", label: "✎ 書く" },
  { tool: "select", label: "⬚ 選ぶ" },
  { tool: "erase", label: "⌫ 消す" },
];

function Separator() {
  return <span className="h-6 w-px bg-zinc-200" aria-hidden />;
}

const input = "rounded border border-zinc-300 bg-white px-1.5 py-0.5 text-sm";

/**
 * テンポの入力欄。Enter・欄から離れたときに決める。範囲外（01 の 5章）・整数でないときは元の値に戻す。
 * Esc で入力をやめて元に戻す
 */
function TempoInput({ tempo, onCommit }: { tempo: number; onCommit: (tempo: number) => void }) {
  const [text, setText] = useState(String(tempo));
  const commit = () => {
    const value = parseTempo(text);
    if (value !== null && isValidTempo(value) && value !== tempo) onCommit(value);
    else setText(String(tempo));
  };
  return (
    <input
      type="number"
      inputMode="numeric"
      aria-label="テンポ"
      min={TEMPO_RANGE.min}
      max={TEMPO_RANGE.max}
      step={1}
      value={text}
      className={`${input} w-16`}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setText(String(tempo));
      }}
    />
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-1 text-sm whitespace-nowrap">
      {label}
      <span className="rounded border border-zinc-300 bg-white px-2 py-1">{children}</span>
    </span>
  );
}

export function EditorToolbar() {
  const tempo = useEditorStore((s) => s.song.tempo);
  const key = useEditorStore((s) => s.song.key);
  const bars = useEditorStore((s) => s.song.bars);
  const tool = useEditorStore((s) => s.tool);
  const setTool = useEditorStore((s) => s.setTool);
  const playback = useEditorStore((s) => s.playback);
  const loop = useEditorStore((s) => s.loop);
  const setLoop = useEditorStore((s) => s.setLoop);
  const player = usePlayer();
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const canUndo = useEditorStore((s) => s.history.past.length > 0);
  const canRedo = useEditorStore((s) => s.history.future.length > 0);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  useUndoShortcuts();
  // ツールバーは画面の幅がわかってから（ブラウザの中だけで）描くので、ここで機械の種類を見てよい
  const mac = isMacPlatform();
  const undoKeys = mac ? "⌘Z" : "Ctrl+Z";
  const redoKeys = mac ? "⌘⇧Z" : "Ctrl+Y";

  return (
    <div
      role="toolbar"
      aria-label="編集の道具"
      className="flex h-11 shrink-0 items-center gap-2 overflow-x-auto border-b border-zinc-200 bg-zinc-50 px-2.5"
    >
      {/* 再生中は「一時停止」に変わる（06 の 5.1） */}
      <button type="button" className={button} onClick={() => void player.togglePlay()}>
        {playback === "playing" ? "❚❚ 一時停止" : "▶ 再生"}
      </button>
      <button type="button" className={button} onClick={player.stop}>
        ■ 停止
      </button>
      <button type="button" className={button} aria-pressed={loop} onClick={() => setLoop(!loop)}>
        ⟲ ループ
      </button>
      <Separator />
      <label className="flex items-center gap-1 text-sm whitespace-nowrap">
        テンポ
        {/* 外から変わったとき（D-04 など）は入力欄を作り直して値を合わせる */}
        <TempoInput key={tempo} tempo={tempo} onCommit={(t) => updateSettings({ tempo: t })} />
      </label>
      <span className="flex items-center gap-1 text-sm whitespace-nowrap">
        キー
        <KeySelects {...key} className={input} onChange={(k) => updateSettings({ key: k })} />
      </span>
      <span className="text-xs whitespace-nowrap text-zinc-600">4/4・{bars}小節</span>
      <button type="button" className={button} onClick={() => setSettingsOpen(true)}>
        ⚙ 曲の設定
      </button>
      {settingsOpen && <SongSettingsDialog onClose={() => setSettingsOpen(false)} />}
      <Separator />
      {TOOLS.map((t) => (
        <button
          key={t.tool}
          type="button"
          className={button}
          aria-pressed={tool === t.tool}
          onClick={() => setTool(t.tool)}
        >
          {t.label}
        </button>
      ))}
      <Field label="グリッド">1/16</Field>
      <Separator />
      <button
        type="button"
        className={button}
        aria-label="元に戻す"
        title={`元に戻す（${undoKeys}）`}
        disabled={!canUndo}
        onClick={undo}
      >
        ↶
      </button>
      <button
        type="button"
        className={button}
        aria-label="やり直し"
        title={`やり直し（${redoKeys}）`}
        disabled={!canRedo}
        onClick={redo}
      >
        ↷
      </button>
    </div>
  );
}
