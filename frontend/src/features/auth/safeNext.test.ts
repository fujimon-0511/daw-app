// ログイン後の戻り先（?next=）の検証のテスト。ほかのサイトへ飛ばされないようにする（#59、PR #98 のレビュー）
import { describe, expect, it } from "vitest";
import { DEFAULT_AFTER_LOGIN, safeNext } from "./safeNext";

describe("safeNext", () => {
  it.each(["/songs", "/songs/abc?tab=1", "/editor#top"])("同じサイトの中のパス %s はそのまま使う", (p) => {
    expect(safeNext(p)).toBe(p);
  });

  it.each([
    "//evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "https://evil.example",
    "javascript:alert(1)",
    "songs",
    "/ok\\evil",
    "/a\nb",
    "",
  ])("%j は使わず、既定の行き先にする", (p) => {
    expect(safeNext(p)).toBe(DEFAULT_AFTER_LOGIN);
  });

  it("無い・配列のときも既定の行き先", () => {
    expect(safeNext(undefined)).toBe(DEFAULT_AFTER_LOGIN);
    expect(safeNext(["/a", "/b"])).toBe(DEFAULT_AFTER_LOGIN);
  });

  it("ログイン・登録の画面自身には戻さない（ぐるぐる防止）", () => {
    expect(safeNext("/login?next=%2Fsongs")).toBe(DEFAULT_AFTER_LOGIN);
    expect(safeNext("/signup")).toBe(DEFAULT_AFTER_LOGIN);
    expect(safeNext("/terms/agree?next=%2Fsongs")).toBe(DEFAULT_AFTER_LOGIN);
  });

  it("退会の画面・API の URL にも戻さない（05 の 7章）", () => {
    for (const p of ["/settings/delete", "/goodbye", "/api/v1/auth/google/start"]) {
      expect(safeNext(p)).toBe(DEFAULT_AFTER_LOGIN);
    }
  });
});
