// ログインなしで見られる画面の共通の枠。ヘッダー（ログイン状態の出し分けつき）とフッターを付ける
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/features/auth";

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      <div className="flex flex-1 flex-col">{children}</div>
      <SiteFooter />
    </>
  );
}
