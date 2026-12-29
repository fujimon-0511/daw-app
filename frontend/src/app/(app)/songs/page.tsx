// S-02 マイページ（曲の一覧）。中身は features/songs
import type { Metadata } from "next";
import { SongListScreen } from "@/features/songs";

export const metadata: Metadata = {
  title: "マイページ | 作曲支援アプリ",
};

export default function SongsPage() {
  return <SongListScreen />;
}
