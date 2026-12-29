import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom は Canvas を描けない（getContext が「未実装」のエラーを出す）ので、何も返さないようにする。
// 描く中身は drawPianoRoll のテストで、偽の Canvas を使って確かめる
// （サーバーの処理のテストは `@vitest-environment node` で動かすので、そのときは何もしない）
if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
}

// テストごとに描画したものを片付ける
afterEach(() => {
  cleanup();
});
