// 共通のヘッダー（06 の 3.2）。S-03 編集画面は小さな専用ヘッダーを使うので、これは付けない
import { HeaderAuth } from "./HeaderAuth";

export function SiteHeader() {
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex h-14 w-full max-w-[960px] items-center px-6">
        <HeaderAuth />
      </div>
    </header>
  );
}
