// #74：音符の右端をつかんで長さを変えられる（本物のブラウザで、マウスで確かめる）
// ピアノロールは canvas なので、「長さを変えるカーソル（↔）が出る所」で音符の右端の位置を調べる
import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./api-mock";

// 鍵盤の幅 KEYBOARD_WIDTH・小節番号の高さ RULER_HEIGHT（src/features/editor/lib/pianoRollLayout.ts）
const KEYBOARD_WIDTH = 44;
const RULER_HEIGHT = 20;
const ROW_Y = RULER_HEIGHT + 60;

/** from〜to（ピアノロールの左からの px）でマウスを動かし、↔ のカーソルになる x を集める */
async function resizeZone(page: Page, from: number, to: number): Promise<number[]> {
  const roll = page.getByTestId("piano-roll-scroll");
  const box = (await roll.boundingBox())!;
  const xs: number[] = [];
  for (let x = from; x <= to; x++) {
    await page.mouse.move(box.x + x, box.y + ROW_Y);
    // カーソルの形は React が描き直してから変わるので、次の描画まで待ってから読む
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const cls = (await roll.getAttribute("class")) ?? "";
    if (cls.includes("cursor-ew-resize")) xs.push(x);
  }
  return xs;
}

test("音符の右端にカーソルを乗せると ↔ になり、つかんで右へ動かすと長くなる", async ({ page }) => {
  await openEditor(page);
  const roll = page.getByTestId("piano-roll-scroll");
  const box = (await roll.boundingBox())!;

  // 16 分音符を 1 つ置く（いちばん短く、つかみにくい音符）
  await roll.click({ position: { x: KEYBOARD_WIDTH + 30, y: ROW_Y } });
  await expect(page.getByRole("button", { name: "元に戻す" })).toBeEnabled();

  // 右端に ↔ の所がある（外側の少しも含めて、数 px はつかめる）
  const before = await resizeZone(page, KEYBOARD_WIDTH, KEYBOARD_WIDTH + 80);
  expect(before.length).toBeGreaterThanOrEqual(5);
  expect(before.length).toBeLessThanOrEqual(8);

  // ↔ の所の真ん中をつかんで、右へ 100px 動かして離す
  const grabX = before[Math.floor(before.length / 2)];
  await page.mouse.move(box.x + grabX, box.y + ROW_Y);
  await page.mouse.down();
  await page.mouse.move(box.x + grabX + 50, box.y + ROW_Y, { steps: 5 });
  await page.mouse.move(box.x + grabX + 100, box.y + ROW_Y, { steps: 5 });
  await page.mouse.up();

  // 右端（↔ の所）が右へ動いている＝長くなった
  const after = await resizeZone(page, grabX + 60, grabX + 140);
  expect(after.length).toBeGreaterThan(0);
  expect(Math.min(...after)).toBeGreaterThan(Math.max(...before) + 50);
});
