# CLAUDE.md（AI への指示書）

このリポジトリで作業する AI（Claude Code）が守るルール。人が読んでもわかるように書く。
くわしい理由は設計書（`docs/design/`）にあるので、迷ったら設計書を読む。設計書と食い違うことをするときは、勝手に決めずに人に確かめる。

## 0. 最初に読むもの

| 読むもの | 何がわかるか |
|---|---|
| `docs/handoff.md` | 今どこまで進んだか、決まったこと、次にやること |
| `docs/design/README.md` | 設計書の一覧と状態 |
| `docs/design/00_architecture.md` | 全体の構成・層の分け方・技術選定 |
| `docs/design/13_common.md` | フォルダ構成・命名・エラー処理・ログ |
| `docs/design/16_infra-cicd.md` | 環境・環境変数・ブランチ・CI/CD |

## 1. 言葉づかい

- 人への説明、設計書、PR・Issue の文章、コードのコメントは **日本語**。初心者にもわかる言葉で書く
- コードの名前（変数・関数・型・ファイル）は英語（3章）

## 2. フォルダの決まり

全体は `docs/design/00_architecture.md` の 11章。

```
frontend/   Next.js（13 の 2.2）
backend/    Go（00 の 5.2、13 の 2.1）
shared/     画面と Go で共通に使う定義（song.schema.json、music-codes.json）
api/        openapi.yaml（API の定義。ここから Go と TypeScript の型を作る）
docs/       設計書・スプリントの振り返り
.github/    CI/CD（workflows/）
```

### 2.1 shared（共通の定義）

- 曲データの形は `shared/song.schema.json`、音域・ドラム・スケール・コードは `shared/music-codes.json` が **ただ 1 つの正解**。画面と Go の両方がここから読み込み、同じ値をコードに書き写さない
- 値を変えるときは、対応する設計書（01・02）も同じ PR で直す
- **例外（Go だけ。2026-12-30 決定、#125）**：Go は `shared/` を embed できない（`backend/` の外にあるため）ので、曲データの形・音域・ドラムの音（pitch）を `backend/internal/domain/song/data.go` に書き写してよい。ただし shared の JSON と食い違わないことをテストで守る（`data_test.go` は music-codes.json、`schema_sync_test.go` は song.schema.json と比べる）。shared の値を変えたら、このテストが落ちるので Go の書き写しも同じ PR で直す。画面（Next.js）は書き写さず shared から読み込む

### 2.2 Go（backend）の層のルール

クリーンアーキテクチャ（00 の 5.1）。**import してよいのは矢印の向きだけ**。

```
interface（HTTP の受付・返事） → usecase（処理の流れ） → domain（型と業務ルール）
infrastructure（DB・JWT・メール・外部 API）は usecase が決めたインターフェースを実装する
```

| 層 | 書くもの | 書いてはいけないもの |
|---|---|---|
| `internal/domain` | 曲・ユーザーの型、業務ルール（曲データのチェック V-01〜V-09 など）、`apperror` | ほかの層の import、DB・HTTP の処理 |
| `internal/usecase` | 「曲を保存する」などの流れ。必要な部品は `usecase/port` にインターフェースで書く | GORM・Echo・HTTP の番号 |
| `internal/interface` | ハンドラー、ミドルウェア、`httperr`（エラーを HTTP の返事に変える） | 業務ルール、DB の直接操作 |
| `internal/infrastructure` | port の実装（GORM、JWT、メール、Claude など）、環境変数の読み込み | 業務ルール |
| `cmd/api` | 部品の組み立て（依存の注入）と起動 | 業務ルール |

- 曲の持ち主の確認（他人の曲を触れない）は usecase で行う（14 の 8.2）
- DB：1 件の登録・更新・削除・ID での取得は GORM、結合・集計・絞り込みの多い検索はネイティブ SQL（00 の 6章）

### 2.3 Next.js（frontend）

- `src/app/` には画面の薄い処理だけを書き、中身は `src/features/<機能>/` に書く（13 の 2.2）
- features どうしで import してよいのは、`components`・`lib` と、ほかの feature の `index.ts` で公開したものだけ
- API の呼び出しは `src/lib/api/` を通す（自動でのトークン更新・エラーの変換をそこで行う。13 の 5.4）
- 外部サービス（Claude・YouTube・メール・Google）はブラウザや Next.js から直接呼ばず、すべて Go から呼ぶ（00 の 2章）
- `frontend/AGENTS.md` は Next.js が自動で作る。Next のドキュメントを読む指示には従い、版を上げる案内は人に確かめる

## 3. 命名

13 の 3章のとおり。

| 対象 | 書き方 | 例 |
|---|---|---|
| API の URL | 英小文字、名詞は複数形、2 語以上は `-` | `/api/v1/songs/{id}/versions` |
| JSON の項目名 | キャメルケース | `displayName`、`updatedAt` |
| DB | 英小文字＋`_` | `email_verified_at` |
| Go | パッケージは英小文字 1 語、ファイルは英小文字＋`_` | `song_repository.go`、`SaveSong` |
| TypeScript | 部品は大文字始まり、フックは `use` 始まり、それ以外は小文字始まり | `PianoRoll.tsx`、`useAutoSave.ts` |
| エラーコード | 英大文字＋`_`、`対象_状態` | `SONG_NOT_FOUND` |
| 環境変数 | 英大文字＋`_` | `PROXY_SHARED_SECRET` |
| 独自ヘッダー | `X-` ＋ 英語 | `X-Request-Id` |

## 4. API・エラー・ログ

- API は OpenAPI（`api/openapi.yaml`）を **先に** 書き、Go は oapi-codegen、TypeScript は openapi-typescript で型を作る（00 の 8章）。生成したファイルは手で直さない
- エラーの返し方は 13 の 5.1 の形（`{"error": {"code", "message", "details", "requestId"}}`）。画面は HTTP の番号ではなく **`code` で動きを決め**、`message` は画面にそのまま出さない（画面の文言は 15 メッセージ一覧）
- Go では `apperror` でエラーを作り、HTTP の番号に変えるのは `httperr` だけ（13 の 5.5）
- ログは slog の JSON。**パスワード・トークン・Cookie・合言葉・曲データの中身・メールアドレス・AI とのやりとりの文章はログに出さない**（13 の 8.1）

## 5. テスト

| 対象 | 使うもの | 置き場所 |
|---|---|---|
| Go | 標準の `testing` ＋ testify | テストする Go のファイルと同じフォルダに `xxx_test.go` |
| 画面の部品 | Vitest ＋ Testing Library | 部品と同じフォルダに `Xxx.test.tsx` |
| 通しテスト | Playwright | `frontend/e2e/` |

- 新しい処理を書いたら、同じ PR でテストも書く。カバレッジの目標は 80%（N-11）
- usecase のテストでは、DB の代わりに port の偽物（モック）を差し込む。DB を用意しなくても業務ルールを確かめられるようにする
- 正常な場合だけでなく、エラーになる場合（チェックで弾かれる、権限が無い、見つからない など）も書く
- テストデータに本物のメールアドレスやパスワードを使わない（`example.com` などを使う）

## 6. Git と GitHub

- main へ直接 push しない。main から作業ブランチ（`feature/〇〇`・`fix/〇〇`・`docs/〇〇`）を作り、PR を出す（16 の 5章）
- Issue に対応するブランチは `feature/<Issue 番号>-<短い英語>` のようにする（例：`feature/1-repo-skeleton`）
- PR の本文は日本語で、何をしたか・確かめたこと・`Closes #番号` を書く
- マージは「Squash and merge」
- **重要な PR**（認証・権限・セキュリティ、DB のテーブル変更、本番・CI/CD・秘密の値・課金の設定、設計書の決定を変えるもの、データ削除）は **人がレビューしてマージする**
- それ以外は、作成者とは別のエージェントがレビューし、問題がなければ（CI があれば通過も確認して）AI がマージしてよい
- コミットの名前・メールアドレスは、このリポジトリに設定済みのもの（GitHub のユーザー名と noreply アドレス）を使い、変えない

## 7. 秘密の値と個人の情報（公開リポジトリ）

このリポジトリは公開されている（16 の 5.1）。

- `.env` はコミットしない。値を空にした `.env.example` だけを入れる
- パスワード・鍵・トークン・合言葉は、コード・設計書・Issue・PR・Actions のログに書かない。置き場所は GitHub Secrets か Cloud Run・Vercel の設定画面（16 の 4.1）
- 本名・個人のメールアドレス・手元のパソコンのユーザー名が入ったパスを書かない（パスは `~/daw-app` のように書く）
- もし秘密をコミットしてしまったら、履歴から消すだけでなく、その値をすぐに作り直して入れ替える

## 8. 設計書を書くとき

- 図は Mermaid で書き、囲み（subgraph）は使わず色で分ける（05 の 2章）
- 表は 6 列くらいまで。長い説明は表の下に書く
- 決まったことは、関係する設計書の「未決事項」と `docs/handoff.md` にも反映する
