// 進捗ダッシュボードの Issue の本文を書き換える（GitHub Actions の progress.yml から動かす）
//
// 必要な環境変数
//   GITHUB_TOKEN      … Issue を読み書きできるトークン（Actions では自動で渡される）
//   GITHUB_REPOSITORY … "持ち主/リポジトリ名"（Actions では自動で入る）
//   DRY_RUN=1         … 書き換えずに、作った本文を表示するだけ（任意）
//
// 実行：node scripts/progress/update.mjs
import { buildDashboard, findDashboardIssue, MARKER } from "./dashboard.mjs";

const API = process.env.GITHUB_API_URL ?? "https://api.github.com";
const token = process.env.GITHUB_TOKEN;
const repo = process.env.GITHUB_REPOSITORY;
const dryRun = process.env.DRY_RUN === "1";

if (!token || !repo) {
  console.error("GITHUB_TOKEN と GITHUB_REPOSITORY を設定してください");
  process.exit(1);
}

const headers = {
  Accept: "application/vnd.github+json",
  Authorization: `Bearer ${token}`,
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "progress-dashboard",
};

async function request(method, path, body) {
  const res = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path} が失敗しました（${res.status}）`);
  return res;
}

// 100 件ずつ、次のページが無くなるまで読む
async function getAll(path) {
  const items = [];
  let url = `${API}${path}${path.includes("?") ? "&" : "?"}per_page=100`;
  while (url) {
    const res = await request("GET", url);
    items.push(...(await res.json()));
    url = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get("link") ?? "")?.[1] ?? null;
  }
  return items;
}

// issues には PR も含まれる（作業中かどうかを、PR の「Closes #番号」で決めるため）
const [issues, milestones, labels] = await Promise.all([
  getAll(`/repos/${repo}/issues?state=all`),
  getAll(`/repos/${repo}/milestones?state=all`),
  getAll(`/repos/${repo}/labels`),
]);

const target = findDashboardIssue(issues);
if (!target) {
  console.error(`本文の先頭に ${MARKER} がある、開いている Issue が見つかりません`);
  process.exit(1);
}

const body = buildDashboard({ issues, milestones, labels, now: new Date() });

if (dryRun) {
  console.log(body);
} else if (target.body === body) {
  console.log(`#${target.number} は変わっていないので書き換えません`);
} else {
  await request("PATCH", `/repos/${repo}/issues/${target.number}`, { body });
  console.log(`#${target.number} を書き換えました`);
}
