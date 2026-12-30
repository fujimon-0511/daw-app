// 登録・ログイン・ログアウト・規約の同意の画面の通しテスト（#59）。
// Go はまだ CI の E2E で起動していないので、API は「覚えている偽の Go」に差し替える（本物の Go を使う通しは real-flow.spec.ts）。
// 偽の Go は、登録・ログインでログイン状態になり、ログアウトで消える、という動きだけを真似る
import { expect, type Page, test } from "@playwright/test";

type Fake = { loggedIn: boolean; termsAgreed: boolean; registered: boolean; calls: Record<string, unknown[]> };

const error = (code: string) => ({ error: { code, message: "", requestId: "e2e" } });

async function installFakeApi(page: Page, init: Partial<Fake> = {}): Promise<Fake> {
  const fake: Fake = { loggedIn: false, termsAgreed: true, registered: false, calls: {}, ...init };
  const record = (name: string, body: unknown) => (fake.calls[name] ??= []).push(body);
  const meBody = () => ({
    id: "0193f6a2-0000-7000-8000-000000000001",
    email: "taro@example.com",
    displayName: "たろう",
    loginMethod: "password",
    emailVerified: false,
    termsAgreed: fake.termsAgreed,
    termsAgreedBefore: true,
    currentTermsVersion: "1.0",
    isAdmin: false,
    reauthValidUntil: null,
  });

  await page.route("**/api/v1/me", (route) =>
    fake.loggedIn
      ? route.fulfill({ status: 200, json: meBody() })
      : route.fulfill({ status: 401, json: error("UNAUTHENTICATED") }),
  );
  await page.route("**/api/v1/auth/refresh", (route) =>
    route.fulfill({ status: 401, json: error("REFRESH_INVALID") }),
  );
  await page.route("**/api/v1/auth/register", (route) => {
    record("register", route.request().postDataJSON());
    fake.loggedIn = true;
    fake.registered = true;
    return route.fulfill({ status: 201, json: { ...meBody(), emailVerified: false } });
  });
  await page.route("**/api/v1/auth/login", (route) => {
    const body = route.request().postDataJSON() as { password: string };
    record("login", body);
    if (!fake.registered || body.password !== "password123") {
      return route.fulfill({ status: 401, json: error("INVALID_CREDENTIALS") });
    }
    fake.loggedIn = true;
    return route.fulfill({ status: 200, json: meBody() });
  });
  await page.route("**/api/v1/auth/logout", (route) => {
    fake.loggedIn = false;
    return route.fulfill({ status: 204 });
  });
  // マイページ（#63）が読む曲の一覧。曲は無い状態にする
  await page.route("**/api/v1/songs", (route) => route.fulfill({ json: { songs: [], maxSongs: 50 } }));
  await page.route("**/api/v1/me/terms-agreement", (route) => {
    record("terms", route.request().postDataJSON());
    fake.termsAgreed = true;
    return route.fulfill({ status: 200, json: meBody() });
  });
  return fake;
}

test("新規登録 → ログアウト → 間違えたパスワード → ログインの順に通せる", async ({ page }) => {
  const fake = await installFakeApi(page);

  await page.goto("/signup");
  await page.getByLabel("表示名").fill("たろう");
  await page.getByLabel("メールアドレス").fill("taro@example.com");
  await page.getByLabel("パスワード", { exact: true }).fill("password123");
  const submit = page.getByRole("button", { name: "登録する" });
  await expect(submit).toBeDisabled(); // 規約に同意するまで押せない
  await page.getByRole("checkbox").check();
  await submit.click();

  // 確認メールの画面（S-08。#61）→「先に曲を作り始める」でマイページへ
  await expect(page).toHaveURL(/\/verify-email$/);
  await expect(page.getByRole("heading", { name: "確認メールを送りました" })).toBeVisible();
  await page.getByRole("link", { name: "先に曲を作り始める" }).click();
  await expect(page).toHaveURL(/\/songs$/);
  await expect(page.getByText("まだ曲がありません")).toBeVisible(); // マイページ（#63）が開く
  expect(fake.calls.register).toEqual([
    { email: "taro@example.com", password: "password123", displayName: "たろう", termsVersion: "1.0" },
  ]);

  // ヘッダーのメニューからログアウト → トップでログイン前の表示に戻る
  await page.getByRole("button", { name: /たろう/ }).click();
  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("link", { name: "ログイン", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "新規登録" })).toBeVisible();

  // 間違えたパスワードではログインできず、文が出る
  await page.getByRole("link", { name: "ログイン", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
  await page.locator("form:visible").getByLabel("メールアドレス").fill("taro@example.com");
  await page.locator("form:visible").getByLabel("パスワード", { exact: true }).fill("wrong-password");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page.locator("form:visible").getByRole("alert")).toContainText("メールアドレスかパスワードが違います");
  await expect(page).toHaveURL(/\/login$/);

  // 正しければログインして、マイページへ
  await page.locator("form:visible").getByLabel("パスワード", { exact: true }).fill("password123");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page).toHaveURL(/\/songs$/);
  await expect(page.getByText("まだ曲がありません")).toBeVisible(); // マイページ（#63）が開く
});

test("ログインが要るページから来たら、ログイン後にそのページへ戻る。ほかのサイトへは飛ばない", async ({ page }) => {
  await installFakeApi(page, { registered: true });

  await page.goto("/songs");
  await expect(page).toHaveURL(/\/login\?next=%2Fsongs$/);
  await page.locator("form:visible").getByLabel("メールアドレス").fill("taro@example.com");
  await page.locator("form:visible").getByLabel("パスワード", { exact: true }).fill("password123");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page).toHaveURL(/\/songs$/);

  await page.context().clearCookies();
  await page.goto("/login?next=%2F%2Fevil.example");
  await page.locator("form:visible").getByLabel("メールアドレス").fill("taro@example.com");
  await page.locator("form:visible").getByLabel("パスワード", { exact: true }).fill("password123");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page).toHaveURL(/localhost:3100\/songs$/);
});

test("規約に同意していない人は、同意するまで先へ進めない", async ({ page }) => {
  const fake = await installFakeApi(page, { loggedIn: true, termsAgreed: false });

  await page.goto("/songs");
  await expect(page).toHaveURL(/\/terms\/agree\?next=%2Fsongs$/);
  const agree = page.getByRole("button", { name: "同意して続ける" });
  await expect(agree).toBeDisabled();
  await page.getByRole("checkbox").check();
  await agree.click();

  await expect(page).toHaveURL(/\/songs$/);
  await expect(page.getByText("まだ曲がありません")).toBeVisible(); // マイページ（#63）が開く
  expect(fake.calls.terms).toEqual([{ termsVersion: "1.0" }]);
});
