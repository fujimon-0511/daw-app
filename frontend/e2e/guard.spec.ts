// ログインが要る画面の守り（05 の 4.7、#58）の通しテスト。
// Go はまだ CI の E2E で起動していないので、API の返事は Playwright で差し替える（本物の Go を使う通しは real-flow.spec.ts）
import { expect, test } from "@playwright/test";

const me = {
  id: "0193f6a2-0000-7000-8000-000000000001",
  email: "user@example.com",
  displayName: "テスト",
  loginMethod: "password",
  emailVerified: true,
  termsAgreed: true,
  termsAgreedBefore: true,
  currentTermsVersion: "1.0",
  isAdmin: false,
  reauthValidUntil: null,
};

const error = (code: string) => ({ error: { code, message: "", requestId: "e2e" } });

test("ログインせずにマイページを開くと、戻り先付きでログイン画面へ移る", async ({ page }) => {
  await page.route("**/api/v1/me", (route) => route.fulfill({ status: 401, json: error("UNAUTHENTICATED") }));
  await page.route("**/api/v1/auth/refresh", (route) => route.fulfill({ status: 401, json: error("REFRESH_INVALID") }));

  await page.goto("/songs");

  await expect(page).toHaveURL(/\/login\?next=%2Fsongs$/);
});

test("アクセストークンが切れていても、自動で更新して開ける", async ({ page }) => {
  let meCalls = 0;
  await page.route("**/api/v1/me", (route) => {
    meCalls++;
    return meCalls === 1
      ? route.fulfill({ status: 401, json: error("UNAUTHENTICATED") })
      : route.fulfill({ status: 200, json: me });
  });
  await page.route("**/api/v1/songs", (route) => route.fulfill({ status: 200, json: { songs: [], maxSongs: 50 } }));
  let refreshCalls = 0;
  await page.route("**/api/v1/auth/refresh", (route) => {
    refreshCalls++;
    return route.fulfill({ status: 200, json: { refreshed: true } });
  });

  await page.goto("/songs");

  // 更新のあと、マイページ（曲の一覧）まで開ける
  await expect(page.getByText("0 / 50 曲")).toBeVisible();
  expect(refreshCalls).toBe(1);
});
