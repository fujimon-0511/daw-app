// ログイン後の画面（○ の画面：S-02・S-11・S-12・S-19・S-20）のまとまり。
// 入るときにログインを確かめる（05 の 4.7）。ヘッダー・フッターを付ける（S-03 編集画面はこの外にある）
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/features/auth";
import { RequireLogin } from "@/lib/guards";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <SiteHeader />
      <div className="flex flex-1 flex-col">
        <RequireLogin>{children}</RequireLogin>
      </div>
      <SiteFooter />
    </>
  );
}
