// S-12 退会
import type { Metadata } from "next";
import { Suspense } from "react";
import { DeleteAccountScreen } from "@/features/account";

export const metadata: Metadata = { title: "退会 | 作曲支援アプリ" };

type Props = { searchParams: Promise<{ error?: string | string[] }> };

// ?error= は実行時にしか分からないので、Suspense の中で読む（ビルド時の描画で止まらないように）
async function DeleteWithError({ searchParams }: Props) {
  const { error } = await searchParams;
  return <DeleteAccountScreen error={typeof error === "string" ? error : undefined} />;
}

export default function Page(props: Props) {
  return (
    <Suspense>
      <DeleteWithError {...props} />
    </Suspense>
  );
}
