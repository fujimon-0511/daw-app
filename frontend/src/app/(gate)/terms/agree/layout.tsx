// S-13 規約への同意の枠。ログインは確かめるが、規約の判定はしない（判定するとぐるぐる回るため。04 の 5章）
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/features/auth";
import { RequireLogin } from "@/lib/guards";

export default function TermsAgreeLayout({ children }: { children: React.ReactNode }) {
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
