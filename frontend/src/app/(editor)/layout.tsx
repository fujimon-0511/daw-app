// S-03 編集画面（/songs/{id}）のまとまり。ログインは確かめるが、共通のヘッダー・フッターは付けない
// （編集画面は小さな専用ヘッダーを使う。06 の 3.2）
import { RequireLogin } from "@/lib/guards";

export default function EditorLayout({ children }: LayoutProps<"/">) {
  return <RequireLogin>{children}</RequireLogin>;
}
