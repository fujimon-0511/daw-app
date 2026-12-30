// 偽の Google（E2E 用、#60）。OpenID Connect の最小限だけを、本物と同じ流れで返す。
// ログイン画面でメールアドレス・名前・番号を自由に入れられる。CI と手元のテストだけで使う（本番の Go は GOOGLE_ISSUER があると起動しない）。
// 起動：node e2e/fake-google.mjs（http://localhost:9900）
import { createHash, createSign, generateKeyPairSync, randomUUID } from "node:crypto";
import { createServer } from "node:http";

const PORT = Number(process.env.FAKE_GOOGLE_PORT ?? 9900);
const ISSUER = `http://localhost:${PORT}`;
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const codes = new Map(); // code → { 出たときの値、選んだ人 }

const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function idToken({ clientId, nonce, sub, email, name, verified }) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: "RS256", typ: "JWT", kid: "k1" })}.${b64({
    iss: ISSUER, aud: clientId, sub, nonce, email, name, email_verified: verified, iat: now, exp: now + 3600,
  })}`;
  return `${body}.${createSign("RSA-SHA256").update(body).sign(privateKey).toString("base64url")}`;
}

function redirectBack(res, params, extra) {
  const url = new URL(params.get("redirect_uri"));
  url.searchParams.set("state", params.get("state") ?? "");
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
  res.writeHead(302, { location: url.href }).end();
}

async function handle(req, res) {
  const url = new URL(req.url, ISSUER);
  const json = (status, value) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const form = new URLSearchParams(raw);

  switch (url.pathname) {
    case "/.well-known/openid-configuration":
      return json(200, {
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/auth`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/jwks`,
        id_token_signing_alg_values_supported: ["RS256"],
      });
    case "/jwks":
      return json(200, { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] });
    case "/auth":
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(`<!doctype html><title>偽の Google</title><h1>偽の Google</h1><form method="post" action="/choose">
        <input type="hidden" name="params" value="${escapeHtml(url.searchParams.toString())}">
        <label>sub <input name="sub"></label><label>email <input name="email"></label><label>name <input name="name"></label>
        <label><input type="checkbox" name="verified" checked> verified</label>
        <button name="action" value="allow">許可</button><button name="action" value="cancel">キャンセル</button></form>`);
    case "/choose": {
      const params = new URLSearchParams(form.get("params"));
      if (form.get("action") === "cancel") return redirectBack(res, params, { error: "access_denied" });
      const code = randomUUID();
      codes.set(code, {
        clientId: params.get("client_id"),
        nonce: params.get("nonce"),
        challenge: params.get("code_challenge"),
        redirectUri: params.get("redirect_uri"),
        sub: form.get("sub"),
        email: form.get("email"),
        name: form.get("name"),
        verified: form.has("verified"),
      });
      return redirectBack(res, params, { code });
    }
    case "/token": {
      const found = codes.get(form.get("code"));
      codes.delete(form.get("code")); // code は 1 回だけ
      const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (!found || found.challenge !== challenge || found.redirectUri !== form.get("redirect_uri")) {
        return json(400, { error: "invalid_grant" });
      }
      return json(200, { access_token: "fake", token_type: "Bearer", expires_in: 3600, id_token: idToken(found) });
    }
    default:
      return res.writeHead(404).end();
  }
}

createServer((req, res) => {
  handle(req, res).catch(() => res.writeHead(500).end());
}).listen(PORT, () => console.log(`偽の Google：${ISSUER}`));
