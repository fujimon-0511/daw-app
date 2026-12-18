import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// テストごとに描画したものを片付ける
afterEach(() => {
  cleanup();
});
