// ログインしていなくても開く、アカウントの画面（S-06・S-07 ほか）の枠。ヘッダーとフッターを付ける
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/features/auth";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      <div className="flex flex-1 flex-col">{children}</div>
      <SiteFooter />
    </>
  );
}
