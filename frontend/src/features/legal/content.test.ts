// 規約・ポリシーの中身が、レビューの結果（#84）とずれないようにするテスト
import { describe, expect, it } from "vitest";

import { CONTACT_EMAIL } from "./contact";
import { privacyPolicy } from "./privacy";
import { termsOfService } from "./terms";
import type { LegalDocument } from "./types";

const textOf = (doc: LegalDocument, id?: string) =>
  doc.sections
    .filter((s) => id === undefined || s.id === id)
    .flatMap((s) => [s.heading, ...s.body.flat()])
    .join("\n");

describe("利用規約の中身", () => {
  it("18 歳以上が使えると書く", () => {
    expect(textOf(termsOfService, "account")).toContain("18 歳以上");
  });

  it("軽い過失の責任をすべて免除しない（消費者契約法 8 条）", () => {
    const text = textOf(termsOfService, "disclaimer");
    expect(text).toContain("通常生じる直接の損害に限って責任を負います");
    expect(text).not.toContain("重大な過失がある場合を除き、責任を負いません");
  });

  it("退会は画面からでき、できないときの連絡先もある（#143）", () => {
    expect(textOf(termsOfService, "withdrawal")).toContain("アカウント設定の画面から、いつでも退会できます");
    expect(textOf(termsOfService, "withdrawal")).toContain(CONTACT_EMAIL);
    expect(textOf(privacyPolicy, "retention")).toContain("アカウント設定の画面から退会できます");
  });

  it("まだ無い機能は「今後追加する予定」の条だけに書く", () => {
    const others = termsOfService.sections.filter((s) => s.id !== "planned");
    expect(textOf({ ...termsOfService, sections: others })).not.toMatch(/AI|MIDI|公開|YouTube|バージョン履歴/);
  });
});

describe("プライバシーポリシーの中身", () => {
  it("お問い合わせ先と、氏名・住所は求めに応じて知らせることを書く", () => {
    const text = textOf(privacyPolicy, "contact");
    expect(text).toContain(CONTACT_EMAIL);
    expect(text).toContain("お求めがあれば");
  });

  it("開示などの請求と、情報を扱う国を書く", () => {
    expect(textOf(privacyPolicy, "rights")).toContain("開示");
    expect(textOf(privacyPolicy, "third-party")).toMatch(/シンガポール[\s\S]*アメリカ/);
  });

  it("使えなくなった記録を消すまでの期間を書く（毎日の片付け、#144）", () => {
    expect(textOf(privacyPolicy, "retention").match(/おおむね 1 日以内に消します/g)).toHaveLength(2);
  });

  it("ブラウザの中に曲が残ることがあると書く", () => {
    expect(textOf(privacyPolicy, "cookie")).toContain("ブラウザの中に一時的に残す");
  });

  it("まだ無い機能を書かない", () => {
    expect(textOf(privacyPolicy)).not.toMatch(/AI|MIDI|公開の設定|書き出|YouTube|Anthropic|バージョン履歴/);
  });
});
