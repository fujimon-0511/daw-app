// 本物の Go・PostgreSQL を使う通しテスト（#70、N-10）：新規登録 → 曲を作る → 変えて保存 → 開き直すと同じ曲。
// ほかの E2E は API を偽物に差し替えているが、これだけは差し替えない。
// Go と DB が要るので、E2E_REAL_API=1 のときだけ動かす（CI の E2E ジョブは Go と DB を起動してから流す。ci.yml）
import { expect, test } from "@playwright/test";

test.skip(!process.env.E2E_REAL_API, "Go と DB を起動して E2E_REAL_API=1 にしたときだけ動かす");

test("新規登録して曲を作り、テンポを変えて保存すると、開き直しても同じ", async ({ page }) => {
  // 毎回ちがうメールアドレスにする（同じ DB で何度流してもぶつからない）
  const email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

  await page.goto("/signup");
  await page.getByLabel("表示名").fill("通しテスト");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード", { exact: true }).fill("password-for-e2e");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "登録する" }).click();

  // 確認メールの画面（S-08。#61）→ 確認は後回しにして、マイページ（曲はまだ無い）→ 曲を作る
  await expect(page).toHaveURL(/\/verify-email$/);
  await page.getByRole("link", { name: "先に曲を作り始める" }).click();
  await expect(page).toHaveURL(/\/songs$/);
  await expect(page.getByText("まだ曲がありません")).toBeVisible();
  await page.getByRole("button", { name: "＋ 最初の曲を作る" }).click();
  await page.getByRole("textbox", { name: "曲名" }).fill("通しの歌");
  await page.getByRole("button", { name: "作る", exact: true }).click();

  // 編集画面でテンポを変えて、Ctrl+S で保存
  await expect(page).toHaveURL(/\/songs\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "通しの歌" })).toBeVisible();
  const status = page.getByRole("status", { name: "保存の状態" });
  await expect(status).toHaveText("✓ 保存済み");
  const tempo = page.getByRole("spinbutton", { name: "テンポ" });
  await tempo.fill("96");
  await tempo.press("Enter");
  await expect(status).toHaveText("● 保存中…");
  // 保存（A-22）の返事を待ってから開き直す
  const saved = page.waitForResponse((res) => res.request().method() === "PUT" && /\/songs\/[^/]+\/data$/.test(res.url()));
  await page.keyboard.press("Control+s");
  expect((await saved).status()).toBe(200);
  await expect(status).toHaveText("✓ 保存済み");

  // 開き直しても同じ
  await page.reload();
  await expect(page.getByRole("spinbutton", { name: "テンポ" })).toHaveValue("96");

  // マイページに戻ると一覧に出ている
  await page.getByRole("link", { name: "← マイページ" }).click();
  await expect(page).toHaveURL(/\/songs$/);
  await expect(page.getByRole("link", { name: "通しの歌" })).toBeVisible();
});

test("ログイン中にログイン・新規登録の画面を開くと、マイページへ移る（05 の 4.7、#110）", async ({ page }) => {
  const email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

  await page.goto("/signup");
  await page.getByLabel("表示名").fill("移動テスト");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード", { exact: true }).fill("password-for-e2e");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "登録する" }).click();
  // 登録後の移動先（マイページ、#61 のあとはメール確認）に移るまで待つ
  await expect(page).not.toHaveURL(/\/signup/);

  await page.goto("/login");
  await expect(page).toHaveURL(/\/songs$/);
  await page.goto("/signup?next=%2Fsongs");
  await expect(page).toHaveURL(/\/songs$/);
});
