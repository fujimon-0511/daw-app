// 本物の Go・PostgreSQL・Mailpit を使う通しテスト（#61、F-06）：
// 確認メールのリンクから確認を最後まで進められる／再設定メールのリンクから新しいパスワードでログインできる。
// Mailpit（手元・CI でメールを受け止めるサーバー）の API で届いたメールを読む。
// E2E_REAL_API=1 と MAILPIT_URL があるときだけ動かす（CI の E2E ジョブは Go・DB・Mailpit を起動してから流す。ci.yml）
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

const mailpit = process.env.MAILPIT_URL;
test.skip(!process.env.E2E_REAL_API || !mailpit, "Go・DB・Mailpit を起動して E2E_REAL_API=1・MAILPIT_URL を入れたときだけ動かす");

type Summary = { ID: string; Subject: string };

/** その宛先に届いた、件名に subject を含むいちばん新しいメールの本文から、リンクを取り出す */
async function linkInMail(request: APIRequestContext, to: string, subject: string, path: string): Promise<string> {
  let link = "";
  await expect
    .poll(
      async () => {
        const res = await request.get(`${mailpit}/api/v1/search`, { params: { query: `to:"${to}"` } });
        const { messages } = (await res.json()) as { messages: Summary[] };
        const found = messages.find((m) => m.Subject.includes(subject));
        if (!found) return "";
        const msg = (await (await request.get(`${mailpit}/api/v1/message/${found.ID}`)).json()) as { Text: string };
        link = msg.Text.match(new RegExp(`https?://\\S+${path}\\?token=[A-Za-z0-9_-]+`))?.[0] ?? "";
        return link;
      },
      { message: `${subject} のメールが届く`, timeout: 15_000 },
    )
    .not.toBe("");
  return link;
}

function uniqueEmail(): string {
  return `e2e-mail-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

async function signup(page: Page, email: string, password: string) {
  await page.goto("/signup");
  await page.getByLabel("表示名").fill("メールの確認");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード", { exact: true }).fill(password);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "登録する" }).click();
  await expect(page).toHaveURL(/\/verify-email$/);
  await expect(page.getByRole("heading", { name: "確認メールを送りました" })).toBeVisible();
}

test("確認メールのリンクを開くと、確認済みになってマイページへ移る", async ({ page, request }) => {
  const email = uniqueEmail();
  await signup(page, email, "password-for-e2e");

  const link = await linkInMail(request, email, "メールアドレスの確認", "/verify-email");
  await page.goto(link);

  await expect(page).toHaveURL(/\/songs$/);
  const me = await page.request.get("/api/v1/me");
  expect(me.status()).toBe(200);
  expect((await me.json()).emailVerified).toBe(true);

  // 同じリンクは 2 回使えない
  await page.goto(link);
  await expect(page.getByText(/リンクの期限が切れています/)).toBeVisible();
});

test("再設定メールのリンクから新しいパスワードを決めると、そのパスワードでログインできる", async ({ page, request }) => {
  const email = uniqueEmail();
  await signup(page, email, "old-password-e2e");
  await page.context().clearCookies();

  await page.goto("/login");
  await page.getByRole("link", { name: "パスワードを忘れた" }).click();
  await expect(page).toHaveURL(/\/password\/forgot$/);
  await page.getByLabel("登録したメールアドレス").fill(email);
  await page.getByRole("button", { name: "再設定のメールを送る" }).click();
  // 返事はいつも 5 秒待ってから来る（14 の 6.3、#148）
  await expect(page.getByRole("heading", { name: "メールを送りました" })).toBeVisible({ timeout: 15_000 });

  const link = await linkInMail(request, email, "パスワードの再設定", "/password/reset");
  await page.goto(link);
  await page.getByLabel("新しいパスワード", { exact: true }).fill("new-password-e2e");
  await page.getByLabel("新しいパスワード（もう一度）").fill("new-password-e2e");
  await page.getByRole("button", { name: "設定する" }).click();

  await expect(page).toHaveURL(/\/login\?reset=1$/);
  await expect(page.getByText("新しいパスワードでログインしてください", { exact: false })).toBeVisible();
  const form = page.locator("form:visible");
  await form.getByLabel("メールアドレス").fill(email);
  await form.getByLabel("パスワード", { exact: true }).fill("old-password-e2e");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(form.getByRole("alert")).toContainText("メールアドレスかパスワードが違います");
  await form.getByLabel("パスワード", { exact: true }).fill("new-password-e2e");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page).toHaveURL(/\/songs$/);
});
