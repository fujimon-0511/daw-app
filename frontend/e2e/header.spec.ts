// ヘッダーのスマホ表示（06 の 3.2、#137）：640px 未満はリンクを ≡ メニューにまとめる
import { expect, test } from "@playwright/test";
import { mockApi } from "./api-mock";

test("640px 未満では ≡ メニュー、640px 以上では横並びのリンクになる", async ({ page }) => {
  await mockApi(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/songs");

  const toggle = page.getByRole("button", { name: "メニュー", exact: true });
  const wide = page.getByRole("navigation", { name: "メイン", exact: true });
  const narrow = page.getByRole("navigation", { name: "メインメニュー" });
  await expect(toggle).toBeVisible();
  await expect(wide).toBeHidden();
  // 横にはみ出さない
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await toggle.click();
  await expect(narrow.getByRole("link", { name: "マイページ" })).toBeVisible();
  await page.mouse.click(20, 700); // 外側
  await expect(narrow).toBeHidden();

  await page.setViewportSize({ width: 640, height: 800 });
  await expect(toggle).toBeHidden();
  await expect(wide.getByRole("link", { name: "マイページ" })).toBeVisible();
});
