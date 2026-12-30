// ログイン後・同意後の戻り先（?next=）の検証（#59、PR #98 のレビュー）。
// 同じサイトの中のパスだけを使い、ほかのサイトへ飛ばされないようにする（オープンリダイレクト対策）。

/** 戻り先が無い（または使えない）ときの行き先：マイページ（S-02） */
export const DEFAULT_AFTER_LOGIN = "/songs";

// ログイン・登録・規約同意の画面自身へ戻すと、ぐるぐる回ってしまう。退会・退会完了にも戻さない（05 の 7章）。
// Go の usecase/auth/next.go と合わせる
const AUTH_PAGES = ["/login", "/signup", "/terms/agree", "/settings/delete", "/goodbye"];

export function safeNext(value: string | string[] | undefined): string {
  if (typeof value !== "string") return DEFAULT_AFTER_LOGIN;
  // `/` で始まり、`//`（別のサイト）で始まらない。`\` や改行などの制御文字を含まない（ブラウザが `/` と同じに扱うため）
  if (!value.startsWith("/") || value.startsWith("//")) return DEFAULT_AFTER_LOGIN;
  if (value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) return DEFAULT_AFTER_LOGIN;
  const path = value.split(/[?#]/)[0];
  if (AUTH_PAGES.includes(path) || path === "/api" || path.startsWith("/api/")) return DEFAULT_AFTER_LOGIN;
  return value;
}
