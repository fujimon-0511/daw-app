// 最初の通しテスト（#50）：編集画面を開く → 音符を置く → 再生する → 再生位置の線が動く
// 音が実際に鳴っているかは E2E では確かめず、人の耳で確かめる（#15）
import { expect, test } from "@playwright/test";
import { openEditor } from "./api-mock";

test("編集画面で音符を置いて再生すると、再生位置の線が動く", async ({ page }) => {
  await openEditor(page);

  const undo = page.getByRole("button", { name: "元に戻す" });
  await expect(undo).toBeDisabled();

  // ピアノロールの左上あたり（鍵盤の右、小節番号の下）をクリックして音符を置く。
  // 44 は鍵盤の幅 KEYBOARD_WIDTH、20 は小節番号の高さ RULER_HEIGHT（src/features/editor/lib/pianoRollLayout.ts）。
  // 寸法が変わって置けなくなったら、すぐ下の「元に戻す」の確認で落ちる
  const KEYBOARD_WIDTH = 44;
  const RULER_HEIGHT = 20;
  const roll = page.getByTestId("piano-roll-scroll");
  await roll.click({ position: { x: KEYBOARD_WIDTH + 30, y: RULER_HEIGHT + 60 } });
  // 置けたら「元に戻す」が押せるようになる（ピアノロールは canvas なので、こちらで確かめる）
  await expect(undo).toBeEnabled();

  // 曲の長さに左右されないように、ループをオンにしてから再生する
  const loop = page.getByRole("button", { name: "⟲ ループ" });
  await loop.click();
  await expect(loop).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "▶ 再生" }).click();
  const playhead = page.getByTestId("playhead");
  await expect(playhead).toBeVisible();

  // 線の位置（transform の x）が時間とともに右へ進む。1 回描かれる（transform が入る）のを待ってから測る
  await expect(playhead).toHaveCSS("transform", /matrix/);
  const xOf = async () =>
    playhead.evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41);
  const first = await xOf();
  await expect.poll(xOf, { timeout: 5_000 }).toBeGreaterThan(first);

  await page.getByRole("button", { name: "■ 停止" }).click();
  await expect(playhead).toBeHidden();
});
