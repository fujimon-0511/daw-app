// S-03 編集画面の仮の入口（S1 はログイン・保存なし）。S2 で /songs/{id} とログイン判定につなぎ、この画面は消す
import type { Metadata } from "next";
import { EditorScreen } from "@/features/editor";

export const metadata: Metadata = {
  title: "編集画面（お試し） | 作曲支援アプリ",
};

export default function EditorTrialPage() {
  return <EditorScreen title="はじめての曲" />;
}
