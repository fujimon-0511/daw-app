// ログイン後の画面（○ の画面：S-02・S-03・S-11・S-12・S-19・S-20）のまとまり。
// 入るときにログインを確かめる（05 の 4.7）。ヘッダーは画面を作る Issue で足す
import { RequireLogin } from "@/lib/guards";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return <RequireLogin>{children}</RequireLogin>;
}
