// 保存の通しテスト（#64・#65）：自動保存・Ctrl+S で保存して、開き直すと同じ曲。ほかの画面が先に保存したら D-05
import { expect, test } from "@playwright/test";
import { openEditor } from "./api-mock";

type Data = { tempo: number; tracks: { notes: unknown[] }[] };

test("テンポを変えて待つと自動で保存され、開き直しても同じ", async ({ page }) => {
  const api = await openEditor(page);
  const status = page.getByRole("status", { name: "保存の状態" });
  await expect(status).toHaveText("✓ 保存済み");

  const tempo = page.getByRole("spinbutton", { name: "テンポ" });
  await tempo.fill("96");
  await tempo.press("Enter");
  await expect(status).toHaveText("● 保存中…");
  await expect(status).toHaveText("✓ 保存済み", { timeout: 10_000 });
  expect((api.songs[0].data as Data).tempo).toBe(96);

  await page.reload();
  await expect(page.getByRole("spinbutton", { name: "テンポ" })).toHaveValue("96");
});

test("音符を置いて Ctrl+S ですぐ保存する。ほかの画面が先に保存していたら D-05 で選ぶ", async ({ page }) => {
  const api = await openEditor(page);
  const status = page.getByRole("status", { name: "保存の状態" });
  const roll = page.getByTestId("piano-roll-scroll");
  // 44 は鍵盤の幅、20 は小節番号の高さ（editor.spec.ts と同じ）
  await roll.click({ position: { x: 44 + 30, y: 20 + 60 } });
  await page.keyboard.press("Control+s");
  await expect(status).toHaveText("✓ 保存済み");
  expect((api.songs[0].data as Data).tracks[0].notes).toHaveLength(1);
  const saved = api.songs[0].revision;

  // 別のタブで先に保存された（更新番号が進んだ）
  api.songs[0].revision = saved + 5;
  await roll.click({ position: { x: 44 + 130, y: 20 + 60 } });
  await page.keyboard.press("Control+s");
  const dialog = page.getByRole("dialog", { name: "別の画面で更新されています" });
  await expect(dialog).toBeVisible();

  await dialog.getByRole("button", { name: "この画面の内容で上書きする" }).click();
  await expect(dialog).toBeHidden();
  await expect(status).toHaveText("✓ 保存済み");
  expect((api.songs[0].data as Data).tracks[0].notes).toHaveLength(2);
  expect(api.songs[0].revision).toBe(saved + 6);
});
