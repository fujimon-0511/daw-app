// 本物の Go・PostgreSQL と、偽の Google（e2e/fake-google.mjs）を使う通しテスト（#60、F-05）
// E2E_REAL_API=1 と FAKE_GOOGLE=1 のときだけ動かす（CI の E2E ジョブ。ci.yml）
import { expect, type Page, test } from "@playwright/test";

test.skip(!process.env.E2E_REAL_API || !process.env.FAKE_GOOGLE, "Go・DB・偽の Google を起動したときだけ動かす");

function newPerson() {
  const id = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  return { sub: `sub-${id}`, email: `e2e-google-${id}@example.com`, name: "グーグル 太郎" };
}

async function chooseOnGoogle(page: Page, person: ReturnType<typeof newPerson>) {
  await expect(page.getByRole("heading", { name: "偽の Google" })).toBeVisible();
  await page.getByLabel("sub").fill(person.sub);
  await page.getByLabel("email").fill(person.email);
  await page.getByLabel("name").fill(person.name);
  await page.getByRole("button", { name: "許可" }).click();
}

test("初めての人は規約に同意してから使える。2 回目はそのままログインできる", async ({ page }) => {
  const person = newPerson();
  await page.goto("/login?next=%2Fsongs%3Ffrom%3Dtest");
  await page.getByRole("link", { name: /Google でログイン/ }).click();
  await chooseOnGoogle(page, person);

  await expect(page).toHaveURL(/\/terms\/agree\?next=/);
  // 同意するまで、ほかの画面へは進めない
  await page.goto("/songs");
  await expect(page).toHaveURL(/\/terms\/agree/);
  await expect(page.getByLabel("表示名")).toHaveValue("グーグル 太郎");
  await page.getByLabel("表示名").fill("ペンネーム");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "同意して続ける" }).click();
  await expect(page).toHaveURL(/\/songs/);

  const me = await (await page.request.get("/api/v1/me")).json();
  expect(me).toMatchObject({ email: person.email, displayName: "ペンネーム", loginMethod: "google", emailVerified: true, termsAgreed: true });
  expect((await page.context().cookies()).some((c) => c.name.endsWith("oauth"))).toBe(false);

  await page.context().clearCookies();
  await page.goto("/login?next=%2Fsongs%3Ffrom%3Dtest");
  await page.getByRole("link", { name: /Google でログイン/ }).click();
  await chooseOnGoogle(page, person);
  await expect(page).toHaveURL(/\/songs\?from=test$/);
});

test("キャンセルすると、ログイン画面に理由が出る", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("link", { name: /Google でログイン/ }).click();
  await page.getByRole("button", { name: "キャンセル" }).click();
  await expect(page).toHaveURL(/\/login\?error=GOOGLE_AUTH_FAILED$/);
  await expect(page.getByText(/Google でのログインができませんでした/)).toBeVisible();
});

test("メールで登録済みのアドレスは、結びつけずにパスワードのログインを案内する", async ({ page }) => {
  const person = newPerson();
  await page.goto("/signup");
  await page.getByLabel("表示名").fill("メールの人");
  await page.getByLabel("メールアドレス").fill(person.email);
  await page.getByLabel("パスワード", { exact: true }).fill("password-for-e2e");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "登録する" }).click();
  await expect(page).toHaveURL(/\/verify-email$/);
  await page.context().clearCookies();

  await page.goto("/login");
  await page.getByRole("link", { name: /Google でログイン/ }).click();
  await chooseOnGoogle(page, person);
  await expect(page).toHaveURL(/\/login\?error=EMAIL_USES_PASSWORD$/);
  await expect(page.getByText(/メールとパスワードでログインしてください/)).toBeVisible();
  expect((await page.request.get("/api/v1/me")).status()).toBe(401);
});

test("退会：ログインした直後は本人確認を飛ばせる。時間がたったら Google で確認し、別の人では進めない（14 の 7章、#143）", async ({ page }) => {
  const person = newPerson();
  await page.goto("/login");
  await page.getByRole("link", { name: /Google でログイン/ }).click();
  await chooseOnGoogle(page, person);
  await expect(page).toHaveURL(/\/terms\/agree/);

  // 規約に同意しない人も退会できる。ログインした直後なので ② から始まる
  await page.getByRole("link", { name: "退会" }).click();
  await expect(page).toHaveURL(/\/settings\/delete$/);
  await expect(page.getByRole("button", { name: "退会する" })).toBeDisabled();

  // 10 分たった（印の Cookie が無い）→ Google で確認。別の人だと進めない
  await page.context().clearCookies({ name: /reauth$/ });
  await page.reload();
  await page.getByRole("button", { name: "Google で確認" }).click();
  await chooseOnGoogle(page, newPerson());
  await expect(page).toHaveURL(/\/settings\/delete\?error=REAUTH_MISMATCH$/);
  await expect(page.getByText(/別の Google アカウントでログインしました/)).toBeVisible();

  // 本人なら ② へ進めて、退会できる
  await page.getByRole("button", { name: "Google で確認" }).click();
  await chooseOnGoogle(page, person);
  await expect(page).toHaveURL(/\/settings\/delete$/);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "退会する" }).click();
  await expect(page).toHaveURL(/\/goodbye$/);
  expect((await page.request.get("/api/v1/me")).status()).toBe(401);
});
