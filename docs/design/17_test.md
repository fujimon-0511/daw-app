# 17 テスト設計（実装しながら最小限に書く）

> 状態：実装中に作成（2026-12-29、#50 で作成）。テストを足すたびに必要な所だけ書き足す。

## 1. どのテストを、どこで、いつ流すか

| 段階 | 道具 | 置き場所 | 手元で流す | CI（ci.yml のジョブ） |
|---|---|---|---|---|
| Go の単体テスト | `testing`＋testify | 同じフォルダの `xxx_test.go` | `go test ./...` | Go（毎回） |
| Go の DB を使うテスト | 同上（本物の PostgreSQL 18） | `internal/infrastructure/persistence` など | `TEST_DATABASE_URL` を入れたときだけ | Go（毎回。PostgreSQL を起動） |
| 画面の部品・ロジック | Vitest＋Testing Library | 部品と同じフォルダの `Xxx.test.tsx` | `npm test` | Next.js（毎回） |
| 通しテスト（E2E） | Playwright（Chromium） | `frontend/e2e/*.spec.ts` | `npm run e2e` | E2E（毎回の PR。2026-12-19 決定） |

- 「毎回」＝ PR と main への push のたび（16 の 6.2）。E2E が遅くなったら、main へのマージ時だけにするかを見直す
- 音が実際に鳴っているか・聞こえ方は E2E で確かめず、人の耳で確かめる（スプリントの振り返りの「耳での確認」。#15）
- Go の DB を使うテストは、パッケージごとに別の DB（`daw_test_<名前>`）を `persistence/testdb` で作って使う（`go test ./...` はパッケージを同時に動かすので、同じ DB だと表を消し合う。#56）
- ログインまわりの usecase のテストは、DB・bcrypt・JWT の代わりに偽物（`usecase/auth/fakes_test.go`）を入れる。本物の bcrypt・JWT は `infrastructure/auth` で、DB の読み書きは `persistence` で確かめる（#57）
- カバレッジの目標は 80%（N-11）。下回っても CI は止めず警告だけ（16 の 6.2）。集計の対象は後で決める

## 2. 通しテスト（E2E）の決まり

- `npm run e2e` で、Playwright が Next.js を自動で起動してからテストする（手元は開発モード、CI は前の手順でビルドした本番の形。ポート 3100）。CI の形を手元で試すときは `npm run build` のあと `CI=1 npm run e2e`
- 再生を確かめるテストは、曲の長さに左右されないようにループをオンにする
- 画面の大きさは 1280×800（06：編集画面は 1280px で使う前提）
- 部品の探し方は、利用者に見える名前（ボタンの文字・`aria-label`）を先に使い、canvas のように見える名前が無いものだけ `data-testid` を使う
- ピアノロールは canvas なので、置いた音符は「元に戻す」が押せるようになったかなど、画面の別の変化で確かめる
- 失敗したときだけ、画面の写真とトレース（操作の記録）を残す。CI では成果物 `playwright-report` として 7 日間残る（Actions の画面からダウンロードし、`npx playwright show-trace` で見る）
- 失敗したら CI は 1 回だけやり直す（たまたまの失敗を減らす）。やり直して通ったテストは、原因を調べて Issue にする

### 2.1 E2E の一覧

| No | ファイル | 確かめること | Issue |
|---|---|---|---|
| E-01 | `e2e/editor.spec.ts` | 編集画面を開く → 音符を置く → 再生 → 再生位置の線が動く → 停止で線が消える | #50 |
| E-03 | `e2e/note-resize.spec.ts` | 16 分音符の右端に ↔ のカーソルが出る所が数 px ある → つかんで右へ動かすと右端が右へ移る | #74 |
| E-02 | `e2e/real-flow.spec.ts` | 本物の Go・DB で、新規登録 → 曲を作る → テンポを変えて保存 → 開き直すと同じ曲 → マイページの一覧に出る | #70 |
| E-04 | `e2e/save.spec.ts` | 自動保存 → 開き直すと同じ。Ctrl+S → ほかの画面が先に保存 → D-05 → 上書き | #64・#65 |

### 2.2 テストを足すとき

1. `frontend/e2e/` に `〇〇.spec.ts` を作る（1 つの流れを 1 本にする）
2. 2.1 の表に 1 行足す
3. ログイン・保存のように Go と DB が要るテストは、`test.skip(!process.env.E2E_REAL_API)` を付けて API を差し替えずに書く。CI の E2E ジョブは PostgreSQL を用意し、Go を `APP_ENV=local`（起動時にマイグレーション）で起動してから、`E2E_REAL_API=1` で流す（#70）。メールの確認が要るテストを足すときは Mailpit も起動する
4. 手元で本物の E2E を流すときは、DB と Go（`APP_ORIGIN=http://localhost:3100`）を起動し、`E2E_REAL_API=1`・`GO_API_URL`・`PROXY_SHARED_SECRET`（Go と同じ値）を付けて `npm run e2e`
