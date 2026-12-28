// 通しテスト（E2E）の設定（N-10、17 テスト設計）。テストは e2e/ に置く。
// 手元：npm run e2e（Next.js を自動で起動する）。CI：ci.yml の「E2E」ジョブで毎回の PR に流す。
import { defineConfig, devices } from "@playwright/test";

const PORT = 3100; // docker compose の Next.js（3000）とぶつからない番号
const isCI = !!process.env.CI;

export default defineConfig({
  testDir: "./e2e",
  // CI では test.only の消し忘れを失敗にし、1 回だけやり直す（たまたまの失敗を減らす）
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers: isCI ? 1 : undefined,
  reporter: isCI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    // 失敗したときだけ、画面の写真とトレース（操作の記録）を残す。CI では成果物として保存する
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // 編集画面は 1280px で使う前提（06）
        viewport: { width: 1280, height: 800 },
        // ヘッドレスでも音の再生（AudioContext）を始められるようにする。音そのものは人の耳で確かめる
        launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
      },
    },
  ],
  webServer: {
    // CI はビルドした本番の形（ビルドは ci.yml の前の手順で済ませる）、手元は開発モードで動かす
    command: isCI ? `npm run start -- -p ${PORT}` : `npm run dev -- -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !isCI,
    timeout: isCI ? 60_000 : 180_000,
  },
});
