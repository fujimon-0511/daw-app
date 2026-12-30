// 進捗ダッシュボードの本文を作る部分（dashboard.mjs）のテスト
// 実行：node --test scripts/progress/
import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
  MARKER,
  parseCatalogLabel,
  linkedIssueNumbers,
  itemStatus,
  toSprints,
  findCurrentSprint,
  findDashboardIssue,
  buildDashboard,
} from "./dashboard.mjs";

// ---- テスト用のデータを作る小さな関数 ----

const label = (name, description = "") => ({ name, description });

const issue = (number, { state = "open", labels = [], milestone = null, reason = null, body = "" } = {}) => ({
  number,
  state,
  state_reason: reason,
  title: `Issue ${number}`,
  body,
  labels: labels.map((name) => ({ name })),
  milestone: milestone ? { title: milestone } : null,
});

const pr = (number, body, state = "open") => ({
  number,
  state,
  title: `PR ${number}`,
  body,
  labels: [],
  milestone: null,
  pull_request: { url: "https://example.com" },
});

const milestone = (title, dueDate, description = "") => ({
  title,
  due_on: `${dueDate}T00:00:00Z`,
  description,
});

// 日本時間の日時を Date にする（テストを読みやすくするため）
const jst = (s) => new Date(`${s}+09:00`);

describe("parseCatalogLabel：機能 ID のラベルを読む", () => {
  test("F のラベルから ID・名前・優先度を取り出す", () => {
    assert.deepEqual(parseCatalogLabel(label("F-01", "ピアノロール（Must）")), {
      id: "F-01",
      kind: "F",
      name: "ピアノロール",
      priority: "Must",
    });
  });

  test("N のラベルも読める", () => {
    assert.deepEqual(parseCatalogLabel(label("N-06", "脆弱性の自動検査（Should）")), {
      id: "N-06",
      kind: "N",
      name: "脆弱性の自動検査",
      priority: "Should",
    });
  });

  test("機能 ID 以外のラベルは null", () => {
    assert.equal(parseCatalogLabel(label("feature", "画面・機能の実装")), null);
    assert.equal(parseCatalogLabel(label("Must", "優先度：必ず作る")), null);
  });

  test("説明に優先度が無いものは null（数えられないため）", () => {
    assert.equal(parseCatalogLabel(label("F-99", "名前だけ")), null);
  });
});

describe("linkedIssueNumbers：PR の本文から閉じる Issue を読む", () => {
  test("Closes・Fixes・Resolves（大文字小文字を問わない）を拾う", () => {
    assert.deepEqual(linkedIssueNumbers("Closes #14\nfixes #3、Resolved #20"), [14, 3, 20]);
  });

  test("ただの参照（#15 など）は拾わない", () => {
    assert.deepEqual(linkedIssueNumbers("#15 の振り返りで決めた"), []);
  });

  test("本文が空でも落ちない", () => {
    assert.deepEqual(linkedIssueNumbers(null), []);
  });
});

describe("itemStatus：機能 1 つの状態", () => {
  test("Issue が無ければ未着手", () => {
    assert.equal(itemStatus([], new Set()), "todo");
  });

  test("全部閉じていれば完了", () => {
    assert.equal(itemStatus([issue(1, { state: "closed" }), issue(2, { state: "closed" })], new Set()), "done");
  });

  test("一部だけ閉じていれば作業中", () => {
    assert.equal(itemStatus([issue(1, { state: "closed" }), issue(2)], new Set()), "doing");
  });

  test("開いている Issue に PR が紐づいていれば作業中", () => {
    assert.equal(itemStatus([issue(2)], new Set([2])), "doing");
  });

  test("開いているだけ（PR なし）なら未着手", () => {
    assert.equal(itemStatus([issue(2)], new Set()), "todo");
  });

  test("「やらない」で閉じた Issue は数えない", () => {
    assert.equal(itemStatus([issue(1, { state: "closed", reason: "not_planned" })], new Set()), "todo");
    assert.equal(
      itemStatus([issue(1, { state: "closed" }), issue(2, { state: "closed", reason: "not_planned" })], new Set()),
      "done",
    );
  });
});

describe("itemStatus：完了を止めない Issue（#47 の Must の数のずれ）", () => {
  const epic = (number, opts = {}) => ({ ...issue(number, opts), title: `【大枠】Issue ${number}` });

  test("【大枠】の Issue が開いたままでも、ほかが全部閉じていれば完了", () => {
    assert.equal(itemStatus([epic(1), issue(2, { state: "closed" })], new Set(), "Must"), "done");
  });

  test("Must の機能に付いた Should・Could の残りが開いていても完了", () => {
    const list = [issue(2, { state: "closed" }), issue(3, { labels: ["Could"] }), issue(4, { labels: ["Should"] })];
    assert.equal(itemStatus(list, new Set(), "Must"), "done");
  });

  test("Should の機能では、Should の残りは完了を止める（Could は止めない）", () => {
    assert.equal(itemStatus([issue(2, { state: "closed" }), issue(3, { labels: ["Should"] })], new Set(), "Should"), "doing");
    assert.equal(itemStatus([issue(2, { state: "closed" }), issue(3, { labels: ["Could"] })], new Set(), "Should"), "done");
  });

  test("Must の残りが開いていれば作業中のまま", () => {
    assert.equal(itemStatus([epic(1), issue(2, { state: "closed" }), issue(3, { labels: ["Must"] })], new Set(), "Must"), "doing");
  });

  test("【大枠】だけなら、それで決める（未着手）", () => {
    assert.equal(itemStatus([epic(1)], new Set(), "Must"), "todo");
  });

  test("【大枠】と低い優先度の Issue だけなら完了にしない", () => {
    assert.equal(itemStatus([epic(1), issue(2, { state: "closed", labels: ["Could"] })], new Set(), "Must"), "doing");
  });
});

describe("toSprints：マイルストーンからスプリントの期間を作る", () => {
  const sprints = toSprints([
    milestone("S2", "2027-01-04", "ログイン・保存（12/29〜1/4）"),
    milestone("S1", "2026-12-28", "打ち込み・再生（12/22〜12/28）"),
  ]);

  test("期日の順に並べ、始まりは前のスプリントの次の日（最初は 6 日前）", () => {
    assert.deepEqual(
      sprints.map((s) => [s.title, s.start, s.end]),
      [
        ["S1", "2026-12-22", "2026-12-28"],
        ["S2", "2026-12-29", "2027-01-04"],
      ],
    );
  });

  test("説明の最後の（期間）は取り除く", () => {
    assert.equal(sprints[0].goal, "打ち込み・再生");
  });

  test("期日の無いマイルストーンは入れない", () => {
    assert.equal(toSprints([{ title: "いつか", due_on: null, description: "" }]).length, 0);
  });

  test("期日は日本時間の日付で読む（15:00Z は次の日の 0 時）", () => {
    assert.equal(toSprints([{ title: "X", due_on: "2026-12-27T15:00:00Z", description: "" }])[0].end, "2026-12-28");
  });
});

describe("findCurrentSprint：今のスプリント", () => {
  const sprints = toSprints([milestone("S1", "2026-12-28"), milestone("S2", "2027-01-04")]);

  test("期間の中なら、そのスプリント", () => {
    assert.deepEqual(findCurrentSprint(sprints, "2026-12-30"), { sprint: sprints[1], phase: "during" });
  });

  test("最終日もそのスプリント", () => {
    assert.equal(findCurrentSprint(sprints, "2026-12-28").sprint.title, "S1");
  });

  test("最初のスプリントより前なら、最初のスプリントの「開始前」", () => {
    assert.deepEqual(findCurrentSprint(sprints, "2026-12-19"), { sprint: sprints[0], phase: "before" });
  });

  test("全部終わったあとは null", () => {
    assert.deepEqual(findCurrentSprint(sprints, "2027-02-01"), { sprint: null, phase: "after" });
  });
});

describe("findDashboardIssue：ダッシュボードの Issue を探す", () => {
  test("本文の先頭に目印がある、開いている Issue を探す", () => {
    const found = findDashboardIssue([
      issue(1, { body: "ふつうの Issue" }),
      issue(47, { body: `${MARKER}\n古い本文` }),
    ]);
    assert.equal(found.number, 47);
  });

  test("PR や閉じた Issue は対象にしない", () => {
    const pull = { ...pr(5, `${MARKER}\n`) };
    assert.equal(findDashboardIssue([pull, issue(6, { state: "closed", body: MARKER })]), null);
  });

  test("目印が本文の途中にあるだけなら対象にしない", () => {
    assert.equal(findDashboardIssue([issue(7, { body: `説明\n${MARKER}` })]), null);
  });

  test("複数あれば番号の小さいほう", () => {
    assert.equal(findDashboardIssue([issue(9, { body: MARKER }), issue(8, { body: MARKER })]).number, 8);
  });
});

describe("buildDashboard：本文を作る", () => {
  const labels = [
    label("F-01", "ピアノロール（Must）"),
    label("F-02", "固定4パート（Must）"),
    label("F-05", "ログイン（Google＋メール）（Must）"),
    label("F-17", "元に戻す／やり直し（Must）"),
    label("F-06", "メール認証・パスワード再設定（Should）"),
    label("N-06", "脆弱性の自動検査（Should）"),
    label("F-13", "AIメロディ生成（Could）"),
    label("N-01", "パスワードのハッシュ化（Must）"),
    label("feature", "画面・機能の実装"),
  ];
  const milestones = [
    milestone("S1", "2026-12-28", "打ち込み・再生（12/22〜12/28）"),
    milestone("S2", "2027-01-04", "ログイン・保存・CI/CD。MVP 完成（12/29〜1/4）"),
    milestone("プレゼン準備", "2027-01-31", "発表資料（1/26〜1/31）"),
  ];
  const issues = [
    issue(6, { state: "closed", labels: ["F-01", "F-02"], milestone: "S1" }),
    issue(8, { state: "closed", labels: ["F-01"], milestone: "S1" }),
    issue(32, { labels: ["F-01"], milestone: "S1" }),
    issue(14, { labels: ["F-17"], milestone: "S1" }),
    issue(5, { state: "closed", labels: ["N-06"], milestone: "S1" }),
    issue(36, { labels: ["F-05"], milestone: "S2" }),
    issue(39, { labels: ["N-01"], milestone: "S2" }),
    issue(50, { state: "closed", reason: "not_planned", labels: ["F-13"], milestone: "S2" }),
    issue(47, { body: `${MARKER}\n古い本文` }),
    pr(35, "Closes #14"),
    pr(33, "Closes #13", "closed"),
  ];
  const body = buildDashboard({ issues, milestones, labels, now: jst("2026-12-30T06:05:00") });
  const lines = body.split("\n");

  test("先頭は目印、次の見出しのすぐあとに Must のまとめ", () => {
    assert.equal(lines[0], MARKER);
    const summary = lines.find((l) => l.includes("Must："));
    assert.match(summary, /Must：1\/4/);
    assert.ok(lines.indexOf(summary) < lines.findIndex((l) => l.includes("更新")));
  });

  test("更新日時は日本時間、今のスプリントは日付から決める", () => {
    assert.ok(body.includes("2026-12-30 06:05（日本時間）"));
    assert.match(body, /今のスプリント：\*\*S2\*\*/);
  });

  test("スプリント表：期間・やること・完了数/全数・状態", () => {
    assert.ok(body.includes("| S1 | 12/22〜12/28 | 打ち込み・再生 | 3/5 | ⚠️ 残り 2 |"));
    assert.ok(body.includes("| S2 | 12/29〜1/4 | ログイン・保存・CI/CD。MVP 完成 | 0/2 | ▶️ 進行中 |"));
    assert.ok(body.includes("| プレゼン準備 | 1/5〜1/31 | 発表資料 | — | 予定 |"));
  });

  test("ダッシュボード自身と PR はスプリントの数に入れない（「やらない」も除く）", () => {
    assert.ok(!body.includes("/3 |"));
  });

  test("Must 機能の表：ID・機能・状態・関係 Issue", () => {
    assert.ok(body.includes("| `F-01` | ピアノロール | 作業中 | #6 #8 #32 |"));
    assert.ok(body.includes("| `F-02` | 固定4パート | ✅ | #6 |"));
    assert.ok(body.includes("| `F-05` | ログイン（Google＋メール） | 未着手 | #36 |"));
    assert.ok(body.includes("| `F-17` | 元に戻す／やり直し | 作業中 | #14 |"));
  });

  test("Must の表には非機能（N）を入れず、別の 1 行にまとめる", () => {
    assert.ok(!body.includes("| `N-01`"));
    assert.match(body, /非機能の Must：0\/1/);
  });

  test("Should・Could は件数のまとめを 1 行ずつ", () => {
    assert.ok(body.includes("- Should（2 件）：✅ 1・作業中 0・未着手 1"));
    assert.ok(body.includes("- Could（1 件）：✅ 0・作業中 0・未着手 1"));
  });

  test("スプリントがすべて終わったら、そう書く", () => {
    const after = buildDashboard({ issues, milestones, labels, now: jst("2027-02-05T06:00:00") });
    assert.match(after, /今のスプリント：すべて終了/);
  });

  test("最初のスプリントの前は「開始前」と書く", () => {
    const before = buildDashboard({ issues, milestones, labels, now: jst("2026-12-19T06:00:00") });
    assert.match(before, /今のスプリント：\*\*S1\*\*（12\/22 から。開始前）/);
  });

  test("開始前でも、最初のスプリントの行は「前倒し中」にする（予定ではなく今の作業）", () => {
    const before = buildDashboard({ issues, milestones, labels, now: jst("2026-12-19T06:00:00") });
    assert.ok(before.includes("| S1 | 12/22〜12/28 | 打ち込み・再生 | 3/5 | ▶️ 前倒し中 |"));
  });
});
