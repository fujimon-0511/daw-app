// S-11 アカウント設定
import type { Metadata } from "next";
import { SettingsScreen } from "@/features/account";

export const metadata: Metadata = { title: "アカウント設定 | 作曲支援アプリ" };

export default function Page() {
  return <SettingsScreen />;
}
