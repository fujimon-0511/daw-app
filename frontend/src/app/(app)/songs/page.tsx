// S-02 マイページの仮の画面。ログインの守り（#58）を確かめるためのもので、中身は #63 で作る
import type { Metadata } from "next";
import { SongsPlaceholder } from "@/features/songs";

export const metadata: Metadata = {
  title: "マイページ | 作曲支援アプリ",
};

export default function SongsPage() {
  return <SongsPlaceholder />;
}
