import { describe, expect, it } from "vitest";

import { metadata as privacyMeta } from "@/app/(public)/privacy/page";
import { metadata as termsMeta } from "@/app/(public)/terms/page";
import { privacyPolicy } from "./privacy";
import { termsOfService } from "./terms";

describe.each([
  ["利用規約", termsOfService, termsMeta],
  ["プライバシーポリシー", privacyPolicy, privacyMeta],
])("%s の版・制定日・title", (name, doc, meta) => {
  it("版は「数字.数字」の形", () => {
    expect(doc.version).toMatch(/^\d+\.\d+$/);
  });

  it("制定日は「2027年1月4日」の形で、実在する日付", () => {
    const m = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(doc.date);
    expect(m).not.toBeNull();
    const [y, mo, d] = [Number(m![1]), Number(m![2]), Number(m![3])];
    const date = new Date(y, mo - 1, d);
    expect(date.getFullYear()).toBe(y);
    expect(date.getMonth()).toBe(mo - 1);
    expect(date.getDate()).toBe(d);
  });

  it("ページの title は「題名 | 作曲支援アプリ」", () => {
    expect(doc.title).toBe(name);
    expect(meta.title).toBe(`${doc.title} | 作曲支援アプリ`);
  });
});
