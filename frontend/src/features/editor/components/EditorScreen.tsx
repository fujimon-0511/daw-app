"use client";

// S-03 編集画面の枠（06 の 5章）。幅 1024px 未満では「編集はパソコンで」に切りかえる（6.3）
// 横パネル（P-01〜P-03）とアイコン列は S3 で足す
import type { Song } from "@/lib/song";
import { PlayerProvider } from "../audio/PlayerProvider";
import { useIsWideScreen } from "../lib/useIsWideScreen";
import { SaveProvider, type SongPersistence } from "../save/SaveProvider";
import { EditorStoreProvider } from "../store/EditorStoreProvider";
import { EditorHeader } from "./EditorHeader";
import { EditorToolbar } from "./EditorToolbar";
import { NarrowScreenNotice } from "./NarrowScreenNotice";
import { PartList } from "./PartList";
import { PianoRoll } from "./PianoRoll";

type Props = {
  /** 曲名。曲データには入っていない（03 の songs テーブル） */
  title: string;
  /** 省くと初期データ（お試し） */
  song?: Song;
  /** 保存の手段（#64・#65）。省くと保存しない（お試し） */
  persistence?: SongPersistence;
};

export function EditorScreen({ title, song, persistence }: Props) {
  const isWide = useIsWideScreen();

  return (
    // 幅が変わってもストアは作り直さない（6.3：読み込み直さずに切りかえる）
    <EditorStoreProvider song={song}>
      {/* 保存は幅が変わっても止めない（狭い画面でも、待っている変更は送る） */}
      <SaveProvider persistence={persistence}>
        {isWide === null ? null : isWide ? (
          // 再生の部品は編集できる幅のときだけ置く（狭くなったら止めて片付ける）
          <PlayerProvider>
            <div className="flex h-dvh flex-col overflow-hidden">
              <EditorHeader title={title} />
              <EditorToolbar />
              <div className="flex min-h-0 flex-1">
                <PartList />
                <PianoRoll />
              </div>
            </div>
          </PlayerProvider>
        ) : (
          <NarrowScreenNotice title={title} />
        )}
      </SaveProvider>
    </EditorStoreProvider>
  );
}
