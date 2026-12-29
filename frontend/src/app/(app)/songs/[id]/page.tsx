// S-03 編集画面（/songs/{id}）。曲を読んで編集画面を出す。中身は features/songs
import type { Metadata } from "next";
import { SongEditorScreen } from "@/features/songs";

export const metadata: Metadata = {
  title: "編集画面 | 作曲支援アプリ",
};

export default async function SongPage({ params }: PageProps<"/songs/[id]">) {
  const { id } = await params;
  return <SongEditorScreen id={id} />;
}
