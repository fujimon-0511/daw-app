// マイページ（S-02）の通しテスト（#63）：曲を作る → 編集画面で開く → 一覧に戻る → 消す。
// Go はまだ E2E で起動していないので、API の返事は差し替える（api-mock.ts。本物の Go を使う通しは real-flow.spec.ts）
import { expect, test } from "@playwright/test";
import { initialSongData, mockApi } from "./api-mock";

test("曲を作って開き、マイページに戻って、確認してから消せる", async ({ page }) => {
  const api = await mockApi(page);

  await page.goto("/songs");
  await expect(page.getByText("まだ曲がありません")).toBeVisible();

  await page.getByRole("button", { name: "＋ 最初の曲を作る" }).click();
  await page.getByRole("textbox", { name: "曲名" }).fill("夏の歌");
  await page.getByRole("button", { name: "作る", exact: true }).click();

  // /songs/{id} で編集画面が開く（曲名がヘッダーに出る）
  await expect(page).toHaveURL(new RegExp(`/songs/${api.songs[0].id}$`));
  await expect(page.getByRole("heading", { name: "夏の歌" })).toBeVisible();
  // 画面から送った曲データは、決まりの初期データ（01 の 4.8）
  expect(api.songs[0].data).toEqual(initialSongData());

  // 一覧に戻ると、曲が 1 つ並んでいる
  await page.getByRole("link", { name: "← マイページ" }).click();
  await expect(page).toHaveURL(/\/songs$/);
  await expect(page.getByText("1 / 50 曲")).toBeVisible();
  await expect(page.getByRole("link", { name: "夏の歌" }).first()).toBeVisible();

  // 削除は確認してから。やめると残る
  await page.getByRole("button", { name: "夏の歌 のメニュー" }).click();
  await page.getByRole("menuitem", { name: "削除" }).click();
  await page.getByRole("button", { name: "やめる" }).click();
  await expect(page.getByRole("link", { name: "夏の歌" }).first()).toBeVisible();

  await page.getByRole("button", { name: "夏の歌 のメニュー" }).click();
  await page.getByRole("menuitem", { name: "削除" }).click();
  await page.getByRole("button", { name: "削除する" }).click();
  await expect(page.getByText("まだ曲がありません")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "削除しました" })).toBeVisible();
  expect(api.songs).toHaveLength(0);
});

test("ほかの人の曲・無い曲を開くと「曲が見つかりません」", async ({ page }) => {
  await mockApi(page);
  await page.goto("/songs/0193f6a2-0000-7000-8000-ffffffffffff");
  await expect(page.getByText("曲が見つかりません")).toBeVisible();
  await page.getByRole("link", { name: "マイページへ" }).click();
  await expect(page).toHaveURL(/\/songs$/);
});
