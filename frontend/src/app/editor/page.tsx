// S-03 編集画面の仮の入口（S1 はログイン・保存なし）。S2 で /songs/{id} とログイン判定につなぎ、この画面は消す
// /editor?sample=dense で、音符 4000 個の確認用の曲を開く（#8）
import type { Metadata } from "next";
import { Suspense } from "react";
import { createDenseSong, EditorScreen } from "@/features/editor";

export const metadata: Metadata = {
  title: "編集画面（お試し） | 作曲支援アプリ",
};

// searchParams は開くたびに変わるので、Suspense の中で読む
async function Editor({ searchParams }: Pick<PageProps<"/editor">, "searchParams">) {
  const { sample } = await searchParams;
  const song = sample === "dense" ? createDenseSong() : undefined;
  return <EditorScreen title="はじめての曲" song={song} />;
}

export default function EditorTrialPage(props: PageProps<"/editor">) {
  return (
    <Suspense>
      <Editor searchParams={props.searchParams} />
    </Suspense>
  );
}
