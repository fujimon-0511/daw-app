// S-13 規約への同意・S-12 退会の枠。ログインは確かめるが、規約の判定はしない
// （S-13 で判定するとぐるぐる回る。S-12 は、同意しない人も退会できるように。04 の 5章）
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/features/auth";
import { RequireLogin } from "@/lib/guards";

export default function GateLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      <div className="flex flex-1 flex-col">
        <RequireLogin checkTerms={false}>{children}</RequireLogin>
      </div>
      <SiteFooter />
    </>
  );
}
