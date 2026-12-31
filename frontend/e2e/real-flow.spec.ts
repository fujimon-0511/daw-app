// 本物の Go・PostgreSQL を使う通しテスト（#70、N-10）：新規登録 → 曲を作る → 変えて保存 → 開き直すと同じ曲。
// ほかの E2E は API を偽物に差し替えているが、これだけは差し替えない。
// Go と DB が要るので、E2E_REAL_API=1 のときだけ動かす（CI の E2E ジョブは Go と DB を起動してから流す。ci.yml）
import { expect, type Page, test } from "@playwright/test";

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

test("退会すると、本人の曲とアカウントだけが消え、同じアドレスでまた登録できる（F-27、#143）", async ({ page, browser }) => {
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const register = async (p: Page, email: string) => {
    await p.goto("/signup");
    await p.getByLabel("表示名").fill("退会テスト");
    await p.getByLabel("メールアドレス").fill(email);
    await p.getByLabel("パスワード", { exact: true }).fill("password-for-e2e");
    await p.getByRole("checkbox").check();
    await p.getByRole("button", { name: "登録する" }).click();
    await expect(p).toHaveURL(/\/verify-email$/);
  };
  const createSong = async (p: Page, title: string) => {
    await p.goto("/songs");
    await p.getByRole("button", { name: "＋ 最初の曲を作る" }).click();
    await p.getByRole("textbox", { name: "曲名" }).fill(title);
    await p.getByRole("button", { name: "作る", exact: true }).click();
    await expect(p).toHaveURL(/\/songs\/[0-9a-f-]{36}$/);
  };

  // ほかの人（この人のデータは残る）
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await register(other, `e2e-other-${stamp}@example.com`);
  await createSong(other, "ほかの人の歌");

  const email = `e2e-delete-${stamp}@example.com`;
  await register(page, email);
  await createSong(page, "消える歌");
  await page.goto("/songs");
  await page.evaluate(() => localStorage.setItem("daw:unsaved:e2e", "{}"));

  // アカウント設定 → 退会。① パスワードが違うと進めない
  await page.goto("/settings");
  await page.getByRole("link", { name: "退会の手続きへ" }).click();
  await page.getByLabel("パスワード", { exact: true }).fill("wrong-password");
  await page.getByRole("button", { name: "次へ" }).click();
  await expect(page.getByText("パスワードが違います")).toBeVisible();
  await page.getByLabel("パスワード", { exact: true }).fill("password-for-e2e");
  await page.getByRole("button", { name: "次へ" }).click();

  // ② 確認 → 退会完了
  await expect(page.getByText(/すべての曲（1曲）が消え/)).toBeVisible();
  await expect(page.getByRole("button", { name: "退会する" })).toBeDisabled();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "退会する" }).click();
  await expect(page).toHaveURL(/\/goodbye$/);
  await expect(page.getByRole("heading", { name: "退会しました" })).toBeVisible();

  // ログアウトし、Cookie も、ブラウザに残した曲データも無い
  expect((await page.request.get("/api/v1/me")).status()).toBe(401);
  expect(await page.context().cookies()).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("daw:unsaved:e2e"))).toBeNull();

  // 同じアドレスでまた登録でき、前の曲は無い
  await register(page, email);
  await page.goto("/songs");
  await expect(page.getByText("まだ曲がありません")).toBeVisible();

  // ほかの人の曲は残っている
  await other.goto("/songs");
  await expect(other.getByRole("link", { name: "ほかの人の歌" })).toBeVisible();
  await otherContext.close();
});
