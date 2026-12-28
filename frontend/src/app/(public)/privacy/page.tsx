// S-15 プライバシーポリシー（/privacy）
import type { Metadata } from "next";
import { LegalArticle, privacyPolicy } from "@/features/legal";

export const metadata: Metadata = {
  title: "プライバシーポリシー | 作曲支援アプリ",
};

export default function PrivacyPage() {
  return <LegalArticle doc={privacyPolicy} />;
}
