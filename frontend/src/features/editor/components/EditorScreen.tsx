"use client";

// S-03 編集画面の枠（06 の 5章）。幅 1024px 未満では「編集はパソコンで」に切りかえる（6.3）
// 横パネル（P-01〜P-03）とアイコン列は S3 で足す
import type { Song } from "@/lib/song";
import { useIsWideScreen } from "../lib/useIsWideScreen";
import { EditorStoreProvider } from "../store/EditorStoreProvider";
import { EditorHeader } from "./EditorHeader";
import { EditorToolbar } from "./EditorToolbar";
import { NarrowScreenNotice } from "./NarrowScreenNotice";
import { PartList } from "./PartList";

type Props = {
  /** 曲名。曲データには入っていない（03 の songs テーブル） */
  title: string;
  /** 省くと初期データ（S1 は保存しないため） */
  song?: Song;
};

export function EditorScreen({ title, song }: Props) {
  const isWide = useIsWideScreen();

  return (
    // 幅が変わってもストアは作り直さない（6.3：読み込み直さずに切りかえる）
    <EditorStoreProvider song={song}>
      {isWide === null ? null : isWide ? (
        <div className="flex h-dvh flex-col overflow-hidden">
          <EditorHeader title={title} />
          <EditorToolbar />
          <div className="flex min-h-0 flex-1">
            <PartList />
            {/* ピアノロール（06 の 5.1 の ④）は #8 で描く */}
            <main
              aria-label="ピアノロール"
              className="flex min-w-0 flex-1 items-center justify-center bg-white text-sm text-zinc-400"
            >
              ピアノロール（準備中）
            </main>
          </div>
        </div>
      ) : (
        <NarrowScreenNotice title={title} />
      )}
    </EditorStoreProvider>
  );
}
