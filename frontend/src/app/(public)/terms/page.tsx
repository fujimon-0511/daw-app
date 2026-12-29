// S-14 利用規約（/terms）
import type { Metadata } from "next";
import { LegalArticle, termsOfService } from "@/features/legal";

export const metadata: Metadata = {
  title: "利用規約 | 作曲支援アプリ",
};

export default function TermsPage() {
  return <LegalArticle doc={termsOfService} />;
}
