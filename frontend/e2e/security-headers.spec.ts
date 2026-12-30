// 安全のためのヘッダー（13 の 9章、N-02。#66）が、画面にも API にも付いているか
import { expect, test } from "@playwright/test";

for (const path of ["/", "/login", "/songs"]) {
  test(`画面 ${path} に安全のためのヘッダーが付く`, async ({ request }) => {
    const headers = (await request.get(path)).headers();
    expect(headers["strict-transport-security"]).toBe("max-age=63072000");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  });
}

for (const path of ["/verify-email", "/password/reset"]) {
  test(`メールのリンクから開く ${path} は、リファラーを送らない`, async ({ request }) => {
    const headers = (await request.get(path)).headers();
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["x-frame-options"]).toBe("DENY");
  });
}

for (const path of ["/songs", "/songs/0193f6a2-0000-7000-8000-000000000001"]) {
  test(`ログインが必要な画面 ${path} は、ブラウザに残さない`, async ({ request }) => {
    expect((await request.get(path)).headers()["cache-control"]).toContain("no-store");
  });
}
