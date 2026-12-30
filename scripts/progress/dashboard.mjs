// 進捗ダッシュボードの本文を作る部分
// GitHub から読んだ Issue・マイルストーン・ラベルを受け取り、Markdown の文字列を返すだけ（通信はしない）。
// 通信して Issue を書き換えるのは update.mjs。

// ダッシュボードの Issue の目印（本文の先頭に置く）
export const MARKER = "<!-- progress-dashboard -->";

const PRIORITIES = ["Must", "Should", "Could"];
const STATUS_TEXT = { done: "✅", doing: "作業中", todo: "未着手" };
const DAY_MS = 24 * 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

// ---- 日付（すべて日本時間で考える） ----

// Date → 日本時間の "YYYY-MM-DD"
const jstDate = (date) => new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);

// Date → 日本時間の "YYYY-MM-DD HH:MM"
const jstDateTime = (date) => new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ");

// "YYYY-MM-DD" に日数を足す
const addDays = (ymd, days) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

// "2026-12-08" → "12/8"
const shortDate = (ymd) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;

// ---- ラベル ----

// "F-01"（説明「ピアノロール（Must）」）のような機能 ID のラベルを読む。それ以外は null
export function parseCatalogLabel(label) {
  const id = /^([FN])-\d{2}$/.exec(label.name);
  if (!id) return null;
  const desc = /^(.*)（(Must|Should|Could)）$/.exec((label.description ?? "").trim());
  if (!desc) return null;
  return { id: label.name, kind: id[1], name: desc[1], priority: desc[2] };
}

// ---- Issue と PR ----

const isPullRequest = (item) => Boolean(item.pull_request);

// 「やらない」で閉じた Issue は、数にも状態にも入れない
const counts = (item) => !isPullRequest(item) && item.state_reason !== "not_planned";

const labelNames = (item) => item.labels.map((l) => (typeof l === "string" ? l : l.name));

// PR の本文の「Closes #14」などから、閉じる予定の Issue 番号を取り出す
export function linkedIssueNumbers(body) {
  const re = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi;
  return [...(body ?? "").matchAll(re)].map((m) => Number(m[1]));
}

// 機能の完了を止めない Issue：
// - 【大枠】の Issue（子の Issue をまとめるだけで、PR では閉じないため）
// - 機能より低い優先度のラベルが付いた残り（Must の機能に付いた Should・Could の細かい残りなど）
const isEpic = (item) => (item.title ?? "").startsWith("【大枠】");
const isLowerPriority = (item, priority) => {
  const rank = PRIORITIES.indexOf(priority);
  if (rank < 0) return false;
  const own = labelNames(item)
    .map((name) => PRIORITIES.indexOf(name))
    .filter((r) => r >= 0);
  return own.length > 0 && Math.min(...own) > rank;
};

// 機能 1 つの状態。issues はその機能のラベルが付いた Issue、linked は開いている PR が紐づく Issue 番号、
// priority はその機能の優先度（省くと、すべての Issue で決める）
export function itemStatus(issues, linked, priority) {
  const list = issues.filter(counts);
  if (list.length === 0) return "todo";
  const main = list.filter((i) => !isEpic(i) && !isLowerPriority(i, priority));
  const closedAll = list.filter((i) => i.state === "closed").length;
  // 完了の判定は、完了を止めない Issue を除いた残りで行う（残りが無ければ全部で）
  if (main.length > 0 ? main.every((i) => i.state === "closed") : closedAll === list.length) return "done";
  if (closedAll > 0) return "doing";
  return list.some((i) => linked.has(i.number)) ? "doing" : "todo";
}

// 本文の先頭に目印がある、開いている Issue を探す（複数あれば番号の小さいほう）
export function findDashboardIssue(items) {
  const found = items
    .filter((i) => !isPullRequest(i) && i.state === "open" && (i.body ?? "").trimStart().startsWith(MARKER))
    .sort((a, b) => a.number - b.number);
  return found[0] ?? null;
}

// ---- スプリント ----

// 期日のあるマイルストーンを期日の順に並べ、期間（start〜end）を付ける。
// 始まりは前のスプリントの次の日。最初のスプリントは期日の 6 日前から（1 週間）。
export function toSprints(milestones) {
  const sorted = milestones
    .filter((m) => m.due_on)
    .map((m) => ({ title: m.title, end: jstDate(new Date(m.due_on)), goal: stripPeriod(m.description) }))
    .sort((a, b) => a.end.localeCompare(b.end));
  return sorted.map((s, i) => ({ ...s, start: i === 0 ? addDays(s.end, -6) : addDays(sorted[i - 1].end, 1) }));
}

// 説明の最後の「（12/22〜12/28）」を取り除く
const stripPeriod = (text) => (text ?? "").replace(/\s*（[^（）]*〜[^（）]*）\s*$/, "").trim();

// 今日（"YYYY-MM-DD"）がどのスプリントか
export function findCurrentSprint(sprints, today) {
  if (sprints.length === 0) return { sprint: null, phase: "after" };
  if (today < sprints[0].start) return { sprint: sprints[0], phase: "before" };
  const sprint = sprints.find((s) => s.start <= today && today <= s.end);
  return sprint ? { sprint, phase: "during" } : { sprint: null, phase: "after" };
}

function sprintRow(sprint, issues, today, current, phase) {
  const list = issues.filter((i) => i.milestone?.title === sprint.title);
  const closed = list.filter((i) => i.state === "closed").length;
  const left = list.length - closed;
  let state;
  if (sprint === current) state = phase === "before" ? "▶️ 前倒し中" : "▶️ 進行中";
  else if (sprint.end < today) state = left === 0 ? "✅ 完了" : `⚠️ 残り ${left}`;
  else state = "予定";
  const done = list.length === 0 ? "—" : `${closed}/${list.length}`;
  return `| ${sprint.title} | ${shortDate(sprint.start)}〜${shortDate(sprint.end)} | ${sprint.goal} | ${done} | ${state} |`;
}

// ---- 本文 ----

export function buildDashboard({ issues, milestones, labels, now }) {
  const today = jstDate(now);
  const realIssues = issues.filter(counts);
  const linked = new Set(
    issues.filter((i) => isPullRequest(i) && i.state === "open").flatMap((pr) => linkedIssueNumbers(pr.body)),
  );

  // 機能 ID ごとの状態
  const items = labels
    .map(parseCatalogLabel)
    .filter(Boolean)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((item) => {
      const related = realIssues.filter((i) => labelNames(i).includes(item.id)).sort((a, b) => a.number - b.number);
      return { ...item, related, status: itemStatus(related, linked, item.priority) };
    });

  const mustF = items.filter((i) => i.priority === "Must" && i.kind === "F");
  const mustN = items.filter((i) => i.priority === "Must" && i.kind === "N");
  const doneCount = (list) => list.filter((i) => i.status === "done").length;

  const sprints = toSprints(milestones);
  const { sprint: current, phase } = findCurrentSprint(sprints, today);
  let currentText;
  if (phase === "before") currentText = `**${current.title}**（${shortDate(current.start)} から。開始前）`;
  else if (phase === "during") currentText = `**${current.title}**（${shortDate(current.start)}〜${shortDate(current.end)}）`;
  else currentText = "すべて終了";

  const summaryLine = (priority) => {
    const list = items.filter((i) => i.priority === priority);
    const n = (s) => list.filter((i) => i.status === s).length;
    return `- ${priority}（${list.length} 件）：✅ ${n("done")}・作業中 ${n("doing")}・未着手 ${n("todo")}`;
  };

  const lines = [
    MARKER,
    "## 📊 進捗ダッシュボード",
    "",
    `**Must：${doneCount(mustF)}/${mustF.length}** 機能が完了（非機能の Must：${doneCount(mustN)}/${mustN.length}）`,
    "",
    `更新：${jstDateTime(now)}（日本時間）　今のスプリント：${currentText}`,
    "",
    "### スプリント",
    "",
    "| スプリント | 期間 | やること | 完了 | 状態 |",
    "|---|---|---|---|---|",
    ...sprints.map((s) => sprintRow(s, realIssues, today, current, phase)),
    "",
    "### Must の機能",
    "",
    "| ID | 機能 | 状態 | Issue |",
    "|---|---|---|---|",
    ...mustF.map(
      (i) =>
        `| \`${i.id}\` | ${i.name} | ${STATUS_TEXT[i.status]} | ${i.related.map((r) => `#${r.number}`).join(" ") || "—"} |`,
    ),
    "",
    "### Should・Could（機能と非機能をあわせた数）",
    "",
    ...PRIORITIES.slice(1).map(summaryLine),
    "",
    "<details><summary>状態の決め方</summary>",
    "",
    "- 機能 ID のラベル（`F-01` など）が付いた Issue から決めます。",
    "- ✅：その Issue が全部閉じている。ただし【大枠】の Issue と、機能より低い優先度のラベルが付いた残り（Must の機能の Should・Could など）は、開いていても完了を止めない。作業中：一部が閉じている、または PR が紐づいている。未着手：それ以外。",
    "- 「やらない」で閉じた Issue と PR は数えません。スプリントの数はマイルストーンに入った Issue の数です。",
    "",
    "</details>",
    "",
    "---",
    "この本文は自動で書き換わります（`.github/workflows/progress.yml`）。手で直しても次の更新で消えます。",
    "",
  ];
  return lines.join("\n");
}
