// S-13 利用規約への同意
import type { Metadata } from "next";
import { TermsAgreeForm } from "@/features/auth";

export const metadata: Metadata = { title: "利用規約への同意 | 作曲支援アプリ" };

export default async function TermsAgreePage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  return <TermsAgreeForm next={typeof next === "string" ? next : undefined} />;
}
