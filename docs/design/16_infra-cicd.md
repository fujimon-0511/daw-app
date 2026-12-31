# 16 環境・デプロイ設計（環境一覧・環境変数・CI/CD）

| 項目 | 内容 |
|---|---|
| 状態 | 確定（2026-12-18） |
| 対応要件 | 要件定義書 6章（システム構成・費用）、N-04 秘密情報、N-06 脆弱性検査、N-11 カバレッジ、N-12 CI/CD |
| 関連 | 00 アーキテクチャ設計（2章 構成、3章 通信、9章、11章 リポジトリ、12章 リスク）、03 データ設計（7章 容量、4.4〜4.6・4.8）、13 共通設計（ログ）、14 認証・権限設計（JWT・メール）、17 テスト設計 |

この設計書では「どこで動かすか（環境）」「設定や秘密の値をどこに置くか（環境変数）」「テストしてから本番へ出す手順（CI/CD）」を決める。
CI（継続的インテグレーション）＝ push のたびに自動でテストすること。CD（継続的デプロイ）＝ テストが通ったら自動で本番へ出すこと。

## 1. 方針

| 決定事項 | 採用 | 理由 |
|---|---|---|
| 構成 | Vercel（Next.js）、Cloud Run（Go）、Neon（PostgreSQL）、GitHub Actions（00 の 2章のとおり） | 無料枠の中で動かせる |
| 地域 | **すべてシンガポール**（2.2） | Neon に東京が無いため、Go と DB と Next.js のサーバー側を同じ場所に集めて、海をまたぐ通信を減らす |
| 環境の数 | **手元（Docker）と本番の 2 つだけ**。ステージング（本番の手前の確認用の環境）は作らない | 1 人の開発で、無料枠と手間を本番に集中させる。代わりに CI で本番に近いテスト（E2E）をする |
| Vercel のプレビュー（PR ごとの試し公開） | **使わない**（2.3） | API が本番の DB を触ってしまう危険をなくすため |
| デプロイ | **GitHub Actions でテストが通ったときだけ**。Cloud Run へは Workload Identity 連携（鍵ファイルなし）、Vercel へは Vercel CLI | 手で本番に出さないので、テストを飛ばした変更が出ない |
| ブランチ | 作業ブランチ → プルリクエスト（PR）→ CI 通過で main へマージ。**main への直接 push は禁止** | main を常に「本番に出してよい状態」に保つ |
| リポジトリ | **GitHub で公開（public）にする**（2026-12-18 決定。5.1） | 無料プランでブランチ保護を使え、Actions も無料で使い放題。秘密の値はリポジトリに置かない |
| 定期の片付け・容量確認 | GitHub Actions のスケジュール実行で **1 日 1 回**。容量 8 割（800MB）を超えたら Issue を自動で作る | サーバーを増やさずに済む。Issue はメールで届く |
| エラー監視サービス | **MVP では入れない**。Cloud Run・Vercel のログ画面で見る | 設定の手間を減らす。困ったら後で足せる |
| メール送信 | **アプリ専用の Gmail の SMTP**（アプリパスワードを環境変数に入れる） | 無料で、独自ドメインが無くても送れる |
| 費用の見張り | Google Cloud にクレジットカードを登録し、**予算アラート（月 500 円）** を設定 | Cloud Run はカード登録が必要。使いすぎにすぐ気づけるようにする |

MVP ＝ 最小限の機能で動く最初の版（Minimum Viable Product）。このアプリではスプリント 1〜2 の範囲（2027/1/4 完成予定）。

## 2. 環境

### 2.1 環境一覧

| 環境 | 何に使う | 画面 | API | DB | メール |
|---|---|---|---|---|---|
| 手元（ローカル） | 開発、手での確認 | Docker の Next.js（`localhost:3000`） | Docker の Go（`localhost:8080`） | Docker の PostgreSQL 18 | Mailpit（`localhost:8025`） |
| CI | 自動テスト | GitHub Actions の中で起動 | 同左 | Actions の中の PostgreSQL 18（毎回空から作る） | Mailpit |
| 本番 | 公開 | Vercel（`xxx.vercel.app`） | Cloud Run | Neon | Gmail の SMTP |

- Mailpit：送ったメールを外に出さず画面で見られる道具
- 手元と CI の PostgreSQL は、本番の Neon と同じ **バージョン 18** にそろえる（#116。Neon で 17 を選べなかったため）
- 手元の起動方法は 10章

### 2.2 本番の構成と地域

```mermaid
---
config: {theme: base, themeVariables: {fontFamily: "Yu Gothic UI, Meiryo, Hiragino Sans, Noto Sans CJK JP, sans-serif", fontSize: 14px, primaryTextColor: "#1f2328", lineColor: "#57606a", edgeLabelBackground: "#ffffff"}, flowchart: {wrappingWidth: 400, nodeSpacing: 40, rankSpacing: 50, padding: 14, curve: basis}}
---
flowchart LR
  classDef pub fill:#ffffff,stroke:#57606a,stroke-width:1.5px,color:#1f2328
  classDef sg fill:#ddf4ff,stroke:#0969da,stroke-width:1.5px,color:#1f2328
  classDef ci fill:#fff8c5,stroke:#9a6700,stroke-width:1.5px,color:#1f2328
  classDef ext fill:#f6f8fa,stroke:#8c959f,stroke-width:1px,stroke-dasharray:4 3,color:#57606a

  B["ブラウザ<br/>（日本）"]:::pub
  CDN["Vercel CDN<br/>画面のファイル<br/>（近くの拠点から配る）"]:::pub
  N["Next.js のサーバー側<br/>Vercel Functions<br/>シンガポール sin1"]:::sg
  G["Go API<br/>Cloud Run<br/>シンガポール asia-southeast1"]:::sg
  D[("PostgreSQL<br/>Neon<br/>シンガポール aws-ap-southeast-1")]:::sg
  AR["Docker イメージ置き場<br/>Artifact Registry<br/>シンガポール"]:::sg
  X["Gmail の SMTP・Google ログイン<br/>Claude API・YouTube API"]:::ext
  GH["GitHub Actions<br/>テスト・デプロイ・毎日の片付け"]:::ci

  B -->|画面| CDN
  B -->|"api/*・サーバーで描く画面"| N
  N -->|"api/* を転送（合言葉つき）"| G
  G --> D
  G --> X
  GH -->|イメージを置く| AR
  AR -->|起動| G
  GH -->|Vercel CLI| N
  GH -->|マイグレーション・片付け| D
```

青＝シンガポールに置くもの、白＝利用者に近い場所、黄＝GitHub、灰色の点線＝外部サービス。

**地域をシンガポールにした理由**

- Neon の地域一覧に **東京（ap-northeast-1）は無い**。アジアで選べるのはシンガポール（`aws-ap-southeast-1`）とシドニーだけ（2026-12-18 に [Neon の公式ドキュメント](https://neon.com/docs/introduction/regions) で確認）
- Go は 1 回の API で DB に何度も問い合わせる。Go を東京、DB をシンガポールに置くと、問い合わせのたびに往復（約 70ms と言われる）がかかる。**Go と DB を同じ地域に置けば、海をまたぐのは「Next.js → Go」の 1 回だけ** になる
- Vercel の Functions（サーバー側の処理）は初期設定が米国東部（`iad1`）なので、**`sin1` に変える**（`vercel.json` の `regions`）。Hobby（無料）プランは 1 地域だけ選べる（[Vercel 公式](https://vercel.com/docs/functions/configuring-functions/region)）。画面のファイル（HTML・JS・CSS）は地域の設定に関係なく、日本に近い拠点から配られる
- Neon（AWS）と Cloud Run（Google Cloud）は会社が違うが、同じシンガポールの中なので通信は短い
- 弱点：日本の利用者からは API の応答が東京に置くより少し遅くなる。00 の 12章のとおり「読み込み中」を出し、自動保存は数秒ごとにまとめて送るので、使い勝手への影響は小さい

### 2.3 Vercel のプレビューを使わない理由

Vercel は PR ごとに試しの URL（プレビュー）を作れるが、**使わない**。Vercel のプロジェクトを GitHub につながず（Git 連携なし）、GitHub Actions から CLI で本番だけを出す。

| 案 | 問題 |
|---|---|
| プレビューの API も本番の Go につなぐ | 作りかけの画面が **本番の DB のデータを書き換える** おそれがある |
| プレビューは画面だけ（API なし） | ほとんどの画面がログインと API を使うので、確かめられることが少ない |
| プレビュー用の Go と DB を用意 | ステージングを作るのと同じ。手間と無料枠を使う |

変更の確認は、手元の Docker と CI の E2E テストで行う。

## 3. 各サービスの設定と無料枠

無料枠などの数字は 2026-12-18 に公式情報で確認した。料金表はよく変わるので、S2 で本番を作るときにもう一度見る。

| サービス | 主な設定 |
|---|---|
| Vercel（Hobby プラン） | Functions の地域 `sin1`。Git 連携なし。`/api/*` を転送する Route Handler の最大実行時間は 60 秒（AI の応答を待つため。18 で見直す） |
| Cloud Run | 地域 `asia-southeast1`。**最小 0 台・最大 2 台**。メモリ 512MiB・CPU 1。CPU は「リクエストの処理中だけ」（リクエスト課金）。タイムアウト 60 秒。誰でもアクセス可（合言葉で守る。4.2）。実行用のサービスアカウントは専用のものを作り、権限を付けない |
| Artifact Registry | 地域 `asia-southeast1`。Go の Docker イメージを置く。**新しい 5 つだけ残す**（自動削除の設定） |
| Neon（Free プラン） | 地域 `aws-ap-southeast-1`、PostgreSQL 18。ブランチ（DB のコピー）は本番の 1 本だけ |
| Cloud Logging（Cloud Run のログ） | 初期設定のまま |
| GitHub Actions | 5章・6章 |
| Gmail（アプリ専用アカウント） | 2 段階認証をオンにして、アプリパスワードを作る。`smtp.gmail.com`、ポート 587 |
| Google ログイン（OAuth） | 同意画面を「本番」に切り替え、誰でもログインできるようにする。使う情報は openid・email・profile だけ。手元用には別の OAuth クライアント（戻り先が `localhost` だけのもの）を作る |
| Google Cloud の予算アラート | 月 500 円。50%・90%・100% でメールが届く |

**無料枠・制限（確認したもの）**

| サービス | 無料枠・制限（確認したもの） |
|---|---|
| Vercel（Hobby プラン） | Functions の最大実行時間 300 秒、1 地域のみ（[公式](https://vercel.com/docs/functions/limitations)）。Hobby は個人の非商用向け。カードを登録しないので請求は起きない |
| Cloud Run | 毎月 200 万リクエスト、18 万 vCPU 秒、36 万 GiB 秒が無料（[公式](https://cloud.google.com/run/pricing)）。**シンガポールは「Tier 2」の地域** で、無料枠は Tier 1 の料金で差し引かれるため、実際に無料で使える量は表の数字より少し少ない（個人の利用なら収まる見込み。2026-12-18 にこのまま進めると決定し、予算アラートで見張る） |
| Artifact Registry | 保存 0.5GB まで無料（請求先アカウント全体で）（[公式](https://cloud.google.com/artifact-registry/pricing)） |
| Neon（Free プラン） | 容量 1GB／プロジェクト（03 の 7章）、計算時間 100 CU 時間／月、**5 分使われないと止まる**（止めない設定は不可）、復元できる期間 **6 時間**（9章）（[公式](https://neon.com/docs/introduction/plans)） |
| Cloud Logging（Cloud Run のログ） | 保存期間 **30 日**（[公式](https://docs.cloud.google.com/logging/quotas)） |
| GitHub Actions | **公開リポジトリなら無料で使い放題**。非公開だと月 12 ドル分（約 2,000 分）まで（[公式](https://docs.github.com/en/billing/concepts/product-billing/github-actions)） |
| Gmail（アプリ専用アカウント） | 1 日 **500 通** まで（[公式](https://support.google.com/mail/answer/22839?hl=en)）。**Google アカウントのパスワードを変えるとアプリパスワードは無効になる**（[公式](https://support.google.com/accounts/answer/185833?hl=en)）ので、そのときは `SMTP_PASSWORD` を入れ直す |
| Google ログイン（OAuth） | 基本の情報だけなら Google の詳しい審査は要らない見込み。アプリ名・ロゴの確認（ブランドの確認）が要るかは **要確認**（S2 で切り替えるときに確かめる） |
| Google Cloud の予算アラート | **アラートは知らせるだけで、使用は止まらない**。届いたら原因（大量アクセスなど）を調べ、必要なら Cloud Run の最大台数を下げる・止める |

## 4. 環境変数

### 4.1 一覧

秘密＝漏れると困る値（コード・GitHub のリポジトリ・ログに出さない）。値そのものはこの設計書に書かない。

**Go（Cloud Run・手元の .env）**

| 環境変数 | 秘密 | 中身 | 決める設計書 |
|---|---|---|---|
| `APP_ENV` | | `local` / `production`（Cookie の Secure などの切り替えに使う） | 16 |
| `PORT` | | 待ち受けるポート。Cloud Run が自動で入れる（手元は 8080） | 16 |
| `DATABASE_URL` | ○ | DB の接続先（Neon は直接接続の URL。4.3） | 16 |
| `PROXY_SHARED_SECRET` | ○ | Next.js との合言葉（4.2） | 16 |
| `PROXY_SHARED_SECRET_PREVIOUS` | ○ | 合言葉を取り替える間だけ入れる古い合言葉（ふだんは空） | 16 |
| `APP_ORIGIN` | | 画面の URL（例：`https://xxx.vercel.app`）。Origin の確認（00 の 4.2）、メールのリンク、Google ログインの戻り先に使う | 16 |
| `JWT_SIGNING_KEY` | ○ | JWT の署名の鍵（方式は 14） | 14 |
| `COOKIE_SIGNING_SECRET` | ○ | `__Host-oauth`・`__Host-reauth` の Cookie の署名（HMAC-SHA256）の鍵。`JWT_SIGNING_KEY` とは別の値（14 の 3.2） | 14 |
| `GOOGLE_CLIENT_ID` | | Google ログインのクライアント ID | 14 |
| `GOOGLE_CLIENT_SECRET` | ○ | 同・秘密の値 | 14 |
| `GOOGLE_ISSUER` | | 偽の Google でテストするときだけ（手元・CI）。本番で入れると起動しない | 14 |
| `SMTP_HOST` / `SMTP_PORT` | | 本番は `smtp.gmail.com` / `587`、手元は Mailpit | 16 |
| `SMTP_USERNAME` | | アプリ専用 Gmail のアドレス | 16 |
| `SMTP_PASSWORD` | ○ | Gmail のアプリパスワード | 16 |
| `MAIL_FROM` | | 送り主の表示（例：`アプリ名 <アドレス>`） | 14 |
| `TERMS_VERSION` | | 今の利用規約の版（03 の 4.1） | 14 |
| `ADMIN_EMAILS` | | 管理者のメールアドレス（カンマ区切り。F-30） | 14 |
| `MAX_SONGS_PER_USER` | | 1 人の曲数の上限（初期値 50。03 の 7章） | 03 |
| `MAX_VERSIONS_PER_SONG` | | 1 曲の履歴の上限（初期値 20。03 の 7章） | 03 |
| `LOG_LEVEL` | | ログの細かさ（本番は `info`） | 13 |
| `RL_LOGIN_IP_PER_MIN` | | ログインの回数の上限・同じ IP から（初期値 10回/1分。13 の 7.1） | 13 |
| `RL_LOGIN_EMAIL_PER_15MIN` | | ログインの回数の上限・同じメールアドレスへ（初期値 5回/15分） | 13 |
| `RL_REGISTER_IP_PER_HOUR` | | 新規登録の回数の上限・同じ IP から（初期値 5回/1時間） | 13 |
| `RL_MAIL_PER_HOUR` | | メール送信の回数の上限・同じメールアドレスへ（初期値 3回/1時間） | 13 |
| `RL_MAIL_IP_PER_HOUR` | | 再設定メールの申込みの回数の上限・同じ IP から（初期値 10回/1時間） | 13 |
| `RL_REAUTH_PER_15MIN` | | 本人確認のやり直しの回数の上限・同じユーザー（初期値 5回/15分） | 13 |
| `RL_GENERAL_PER_MIN` | | すべての API の回数の上限（初期値 120回/1分。13 の 7.2） | 13 |
| `ANTHROPIC_API_KEY` | ○ | Claude API の鍵（S3 から） | 18 |
| `YOUTUBE_API_KEY` | ○ | YouTube Data API の鍵（S4 から） | 19 |

AI の回数の上限など、S3 以降で増える環境変数は 18・19 で足す。

**Next.js（Vercel・手元の .env）**

| 環境変数 | 秘密 | 中身 |
|---|---|---|
| `GO_API_URL` | | Go の URL（Cloud Run の URL。手元は `http://backend:8080`） |
| `PROXY_SHARED_SECRET` | ○ | Go との合言葉（Go と同じ値） |

- 画面（ブラウザ）に渡してよい値は名前が `NEXT_PUBLIC_` で始まるものだけ。**秘密の値には絶対に `NEXT_PUBLIC_` を付けない**（付けるとブラウザに丸見えになる）。今のところ `NEXT_PUBLIC_` の値は無い
- Vercel では秘密の値を「Sensitive（登録後は画面でも見えない）」にする

**GitHub Actions**

| 名前 | 置き場所 | 中身 |
|---|---|---|
| `DATABASE_URL` | Secrets（秘密） | Neon の直接接続の URL。マイグレーションと毎日の片付けで使う |
| `VERCEL_TOKEN` | Secrets（秘密） | Vercel CLI でデプロイするための鍵 |
| `VERCEL_ORG_ID` / `VERCEL_PROJECT_ID` | Variables（秘密でない） | デプロイ先の Vercel プロジェクト |
| `GCP_PROJECT_ID` / `GCP_REGION` / `CLOUD_RUN_SERVICE` | Variables | デプロイ先（地域は `asia-southeast1`） |
| `GCP_ARTIFACT_REPO` | Variables | Go のイメージを置く Artifact Registry のリポジトリ名（#68 で追加） |
| `DEPLOY_ENABLED` | Variables | `true` のときだけ `deploy.yml` がデプロイする。本番の用意（12章）が終わるまでは入れない（#68 で追加。6.7） |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` / `GCP_DEPLOY_SERVICE_ACCOUNT` | Variables | Workload Identity 連携の設定（6.4）。鍵ではないので秘密にしなくてよい |
| `APP_URL` | Variables | デプロイ後の動作確認で開く URL |
| `DB_SIZE_ALERT_MB` | Variables | 容量の通知の境目（800） |

**秘密の値の置き場所のルール（N-04）**

- 本番の値は **Cloud Run・Vercel の設定画面に手で 1 回登録する**。デプロイは新しいイメージを出すだけで、登録した環境変数はそのまま引き継がれる。GitHub に置く秘密は、CI で使う `DATABASE_URL` と `VERCEL_TOKEN` だけにする（コピーが増えるほど漏れやすいため）
- Cloud Run の環境変数は、Google Cloud の画面を見られる人（自分だけ）には見える。MVP ではこれで十分とし、Secret Manager（秘密を別に保管するサービス）は使わない
- 手元は `.env`（Git に入れない。`.gitignore` に書く）。Git には値を空にした `.env.example` だけを入れる
- 手元・CI では本番の秘密を使わない（手元用の鍵・OAuth クライアントを別に作る）
- 値を変えたときは、この 4.1 の表と食い違わないようにする（この表を正とする）

### 4.2 Next.js と Go の合言葉（00 の未決事項）

| 項目 | 決めたこと |
|---|---|
| 作り方 | 32 バイト以上のランダムな値（例：`openssl rand -base64 32`） |
| 渡し方 | 同じ値を Vercel の `PROXY_SHARED_SECRET` と Cloud Run の `PROXY_SHARED_SECRET` に登録する |
| 付け方 | Next.js が Go へ転送するとき、ヘッダー `X-Proxy-Secret` に付ける。ブラウザから来たリクエストに同じ名前のヘッダーがあっても捨てて付け直す |
| 確かめ方 | Go のミドルウェアで比べる。比べるのにかかる時間から推測されないよう、時間が一定の比べ方（Go の `crypto/subtle`）を使う。合わなければ 404（API があることも教えない。13 の 4.1。2026-12-29 に 403 から直した） |
| 長さ | 本番は 32 バイトより短いと Go が起動しない（設定の間違いに早く気づくため。手元は短くてもよい） |
| 取り替え方 | ①Cloud Run に新しい値を `PROXY_SHARED_SECRET`、古い値を `PROXY_SHARED_SECRET_PREVIOUS` に入れる（両方受け付ける）→ ②Vercel を新しい値にして出し直す → ③Cloud Run の `PREVIOUS` を空にする。漏れたかもしれないときに行う |

Cloud Run の「認証が必要」の設定（Google のアカウントで呼び出しを守る機能）は使わない。Vercel から使うには鍵の受け渡しが増えて複雑になるため。00 の 3.1 のとおり合言葉で守る。

### 4.3 DB への接続

- Go は Neon の **直接接続**（プーラーを通さない接続）を使い、1 台あたりの接続数を **最大 5** にする（Cloud Run は最大 2 台なので、全体で最大 10）。台数が少ないので、プーラー（接続をまとめる仕組み）は使わない
- Neon は 5 分使われないと止まり、最初の接続が数秒遅くなる（00 の 12章）。接続のタイムアウトは長め（10 秒程度）にする
- 手元・CI は Docker の PostgreSQL に接続する

## 5. ブランチとタグ

```
main ←(PR・CI 通過でマージ)─ feature/s1-piano-roll などの作業ブランチ
```

| ルール | 内容 |
|---|---|
| 作業ブランチ | `feature/〇〇`、`fix/〇〇`、`docs/〇〇`。main から作る |
| PR | 作業ブランチから main へ。CI（6.2）がすべて通らないとマージできない |
| main の保護 | GitHub のブランチ保護で、直接 push・強制 push・削除を禁止し、「CI が通ること」をマージの条件にする。1 人開発なので、他の人の承認（レビュー）は条件にしない |
| マージの方法 | 「Squash and merge」（PR の中のコミットを 1 つにまとめる）。main の履歴が PR 単位で読みやすくなる |
| デプロイのタグ | main へのデプロイが成功したら、そのコミットに `deploy-YYYYMMDD-HHMM`（日本時間）のタグを自動で付ける。いつ何を出したかがわかり、戻すときの目印になる |
| スプリントの終わり | スプリントの最後のデプロイに `sprint-1` などのタグを手で付ける（振り返り・プレゼン用） |

### 5.1 リポジトリを公開にする（2026-12-18 決定）

GitHub の無料プランでは、ブランチ保護は **公開リポジトリでしか使えない**（非公開で使うには有料の Pro が必要）。また Actions も公開なら無料で使い放題。そのため **リポジトリは公開にする**。秘密は 4.1 のルールで GitHub に置かないので、公開しても漏れない。

公開にするうえでの注意：

- **`.env` は絶対にコミットしない**。最初のコミットの前に `.gitignore` に `.env`・`.env.*`（`.env.example` は除く）を書く。Git には値を空にした `.env.example` だけを入れる
- 秘密の値（パスワード・鍵・合言葉）は、**GitHub Secrets（CI で使う 2 つだけ）か、Cloud Run・Vercel の設定画面** に置く（4.1）。コード・設計書・Issue・PR のコメント・Actions のログに書かない
- テストデータ（03 の 9章）には、本物のメールアドレスやパスワードを使わない（`example.com` などを使う）
- GitHub の「Secret scanning」と「Push protection」（鍵らしい文字列を push しようとすると止めてくれる機能。公開リポジトリは無料）をオンにする
- もし秘密をコミットしてしまったら、履歴から消すだけでは足りない（すでに見られた可能性がある）。**その値をすぐ作り直して入れ替える**（合言葉なら 4.2 の取り替え方）
- 設計書（`docs/`）も公開される。個人の情報（本名・個人のメールアドレスなど）は書かない

## 6. CI/CD

### 6.1 流れ

```mermaid
---
config: {theme: base, themeVariables: {fontFamily: "Yu Gothic UI, Meiryo, Hiragino Sans, Noto Sans CJK JP, sans-serif", fontSize: 14px, primaryTextColor: "#1f2328", lineColor: "#57606a", edgeLabelBackground: "#ffffff"}, flowchart: {wrappingWidth: 400, nodeSpacing: 40, rankSpacing: 50, padding: 14, curve: basis}}
---
flowchart TD
  classDef pub fill:#ffffff,stroke:#57606a,stroke-width:1.5px,color:#1f2328
  classDef ci fill:#fff8c5,stroke:#9a6700,stroke-width:1.5px,color:#1f2328
  classDef prod fill:#ddf4ff,stroke:#0969da,stroke-width:1.5px,color:#1f2328
  classDef dec fill:#f6f8fa,stroke:#1f2328,stroke-width:1.5px,color:#1f2328
  classDef goal fill:#dafbe1,stroke:#1a7f37,stroke-width:1.5px,color:#1f2328
  classDef ng fill:#ffebe9,stroke:#cf222e,stroke-width:1.5px,color:#1f2328

  P["作業ブランチに push・PR を作る"]:::pub
  C1["CI（6.2）"]:::ci
  OK1{"すべて通った？"}:::dec
  M["main へマージ"]:::pub
  C2["CI をもう一度（main の内容で）"]:::ci
  MG["マイグレーション<br/>（Neon のテーブルを更新）"]:::prod
  CR["Go を Cloud Run へ"]:::prod
  VC["Next.js を Vercel へ"]:::prod
  SM{"動作確認<br/>（/api/v1/health/db が OK？）"}:::dec
  TAG(["タグを付けて完了"]):::goal
  FIX(["直して push し直す<br/>（マージできない）"]):::ng
  STOP(["そこで止まる。メールで通知<br/>（戻し方は 6.6）"]):::ng

  P --> C1
  C1 --> OK1
  OK1 -->|はい| M
  OK1 -->|いいえ| FIX
  M --> C2
  C2 -->|通った| MG
  C2 -->|失敗| STOP
  MG --> CR
  CR --> VC
  VC --> SM
  SM -->|はい| TAG
  SM -->|いいえ| STOP
```

- ワークフロー（Actions の手順書）は 3 つ：`ci.yml`（PR と push のたび）、`deploy.yml`（main へのマージ）、`maintenance.yml`（毎日。7章）
- `deploy.yml` は `ci.yml` を呼び出して同じテストをしてから進む。デプロイは 1 つずつ（同時に 2 つ走らせない設定にする）
- マイグレーションは `backend` で `go run ./cmd/migrate up` を `DATABASE_URL` 付きで流す（#54 で用意。03 の 8章）
- Neon が止まっていて最初の接続に失敗することがあるので、10 秒おきに 5 回まで試す（#139）。SQL が途中で失敗した印（dirty）が付いたときは、やり直さずに止める
- Actions のログは誰でも見られるので、マイグレーションの失敗は原因の種類（番号と SQL の行）だけを出し、接続先は出さない（#168。13 の 8.1）
- **マイグレーションを先、プログラムを後** に出す。そのため、マイグレーションは「古いプログラムでも動く形」で書く（列を消すときは、先にプログラムで使うのをやめてから、次のデプロイで消す）
- 途中で失敗したら、それより後は行わない。失敗は GitHub からメールで届く

### 6.2 CI の中身（`ci.yml`）

| ジョブ | 行うこと | 失敗の扱い |
|---|---|---|
| Go | `go vet`、golangci-lint（書き方のチェック）、`go test -race`（単体テスト。PostgreSQL 18 を Actions の中で起動し、マイグレーションのテストも流す）、カバレッジ集計 | テスト・lint の失敗で止める |
| Next.js | ESLint、TypeScript の型チェック、Vitest（部品のテスト）、カバレッジ集計、`next build` | 同上 |
| OpenAPI | `openapi.yaml` から Go と TypeScript の型を作り直し、コミットされているものと同じか確かめる（00 の 8章） | 違えば止める（作り直し忘れを防ぐ） |
| E2E | PostgreSQL 18 と Mailpit を Actions の中で起動 → マイグレーション → テストデータ（03 の 9章）→ Go と Next.js を起動 → Playwright（Chromium）で「ログイン → 打ち込み → 保存」などを通す（N-10） | 止める。失敗時は画面の写真と記録を Actions に残す |
| 脆弱性検査 | 6.3 | 6.3 |

- E2E は #50 で作成した。今は Next.js だけを起動して `npm run e2e` を流す（Go・DB が要るテストを足すときに PostgreSQL などを起動する。17 の 2章）

**カバレッジ（N-11）**：目標 80%。**下回っても CI は止めず、警告だけ出す**（PR の画面に警告と数字を表示する）。何をカバレッジの対象にするか（生成したコードを除くなど）は 17 テスト設計で決める。

### 6.3 脆弱性検査（N-06）

脆弱性＝ライブラリに見つかった、攻撃に使われうる欠陥。

| 道具 | 何を見る | いつ | 失敗の扱い |
|---|---|---|---|
| Dependabot（GitHub の機能） | Go・npm・GitHub Actions・Docker イメージの古い版や脆弱性 | 週 1 回。見つけたら更新の PR を自動で作る | PR を CI に通してからマージする |
| govulncheck（Go 公式） | Go のライブラリの脆弱性のうち、**実際に呼んでいる部分** だけ | CI のたび | 見つかったら止める |
| npm audit | npm のライブラリの脆弱性 | CI のたび | 本番で使うライブラリに「high」以上があれば止める。開発用だけのものは警告 |

Dependabot の更新 PR は、小さな更新（パッチ・マイナー）をまとめて 1 つの PR にして、数を増やしすぎない。

### 6.4 Cloud Run へのデプロイ

1. GitHub Actions が **Workload Identity 連携** で Google Cloud にログインする
   - Workload Identity 連携＝ GitHub が発行する「このリポジトリの Actions です」という短時間の証明書で Google Cloud に入る仕組み。**鍵ファイルを作らないので、鍵が漏れる心配が無い**
   - 受け入れる条件を「このリポジトリの main ブランチ」に絞る
   - デプロイ用のサービスアカウントには、Cloud Run の更新・イメージの登録に必要な権限だけを付ける
2. Go の Docker イメージを作り、Artifact Registry に置く（タグはコミットの ID）
3. 新しいイメージに切り替える。出し方は `gcloud run deploy` ではなく **`gcloud run services replace`**（2026-12-30 決定、#68）
   - 理由：probe（Cloud Run が「動いているか」を確かめる呼び出し）は Go に直接届くので、合言葉のヘッダーを付けないと断られる（8.1）。`gcloud run deploy` では probe にヘッダーを付けられない
   - 手順：今の設定を `gcloud run services describe --format export` でファイルに読み出し、**イメージと probe だけ**書き換えて `gcloud run services replace` で出す。地域・台数・環境変数などはそのまま引き継ぐ
   - 合言葉は Cloud Run に登録済みの `PROXY_SHARED_SECRET` を使い、GitHub には置かない
   - **注意**：イメージと probe の設定は `deploy.yml`（ファイル）で変える。Cloud Run の画面で変えても、次のデプロイで `deploy.yml` の内容に戻る

### 6.5 Vercel へのデプロイ

Vercel CLI で `vercel pull`（設定を取得）→ `vercel build --prod`（Actions の中で作る）→ `vercel deploy --prebuilt --prod`（作ったものを出す）。Git 連携をしていないので、ここ以外から本番に出ることはない。

- CLI は **リポジトリの一番上** で動かし、Vercel の Root Directory を `frontend` にする。`next.config.ts` が `shared/` を読むために `outputFileTracingRoot` をリポジトリの一番上にしていて、`frontend` の中で動かすとファイルの場所がずれて失敗するため（2026-12-31、#159）
- CLI の版は Node.js 26 を知っているものにする（58.4.4 は知らずに失敗した。69.11.1 でビルドできることを確かめた）
- 地域 `sin1` は `frontend/vercel.json` に書く。念のため Vercel の画面（Settings → Functions）でも同じにする

### 6.6 うまくいかなかったときの戻し方

| 何を | 戻し方 |
|---|---|
| Go | Cloud Run の画面（または `gcloud`）で、前のリビジョン（前に出した版）に通信を 100% 戻す |
| Next.js | Vercel の画面で前の本番デプロイに戻す（Instant Rollback。Hobby で戻せる範囲は **要確認**） |
| DB | **自動では戻さない**。マイグレーションは「戻す SQL（down）」を用意するが、本番では原則使わず、直す SQL を新しく足して前に進める（データを消す危険を避ける）。データが壊れたときは Neon の復元（9章、6 時間以内） |

**マイグレーションが途中で失敗し、印（dirty）が付いたとき**：印を消すまで、次のデプロイも同じ所で止まる。Neon の SQL Editor で次の順に直す（人の作業）

1. `SELECT version, dirty FROM schema_migrations;` で、失敗した番号を確かめる
2. その番号の SQL が、どこまで DB に入ったかをテーブルを見て確かめる。途中まで入っていたら、手で元に戻す
3. 1 つ前の番号に戻して印を消す：`UPDATE schema_migrations SET version = <1 つ前の番号>, dirty = false;`（最初の 1 つで失敗したときは `DELETE FROM schema_migrations;`）
4. SQL のファイルを直して PR からやり直す（本番でまだ成功していない番号なので、同じファイルを直してよい）

戻したら、原因を直して PR からやり直す（main の内容と本番がずれたままにしない）。

### 6.7 `deploy.yml` を動かすための設定（#68）

`deploy.yml` は、リポジトリ変数 `DEPLOY_ENABLED` が `true` になるまでデプロイを飛ばす（CI だけ流れ、「デプロイは止めています」と表示される）。本番の用意（12章、#67）が終わったら、次を入れてから `DEPLOY_ENABLED` を `true` にする。

**入れ方**：GitHub のリポジトリの Settings → Secrets and variables → Actions。秘密は「Secrets」タブ、それ以外は「Variables」タブに入れる（どちらも Repository の方）。値はこの設計書・コード・チャットに書かない。

| 名前 | 種類 | 入れる値（例） |
|---|---|---|
| `DATABASE_URL` | Secret | Neon の直接接続の URL（4.3） |
| `VERCEL_TOKEN` | Secret | Vercel の Account Settings → Tokens で作った鍵（期限付きにする） |
| `VERCEL_ORG_ID` / `VERCEL_PROJECT_ID` | Variable | 手元で `vercel link` したときの `.vercel/project.json` の `orgId`・`projectId` |
| `GCP_PROJECT_ID` / `GCP_REGION` | Variable | Google Cloud のプロジェクト ID ／ `asia-southeast1` |
| `CLOUD_RUN_SERVICE` | Variable | Cloud Run のサービス名 |
| `GCP_ARTIFACT_REPO` | Variable | Artifact Registry のリポジトリ名（Docker 形式） |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | Variable | `projects/<番号>/locations/global/workloadIdentityPools/<プール>/providers/<プロバイダ>` |
| `GCP_DEPLOY_SERVICE_ACCOUNT` | Variable | デプロイ用のサービスアカウントのメールアドレス |
| `APP_URL` | Variable | 本番の画面の URL（例：`https://xxx.vercel.app`。最後の `/` は付けない） |
| `DEPLOY_ENABLED` | Variable | 上をすべて入れてから `true` |

**Google Cloud 側で必要なこと**

- Workload Identity のプロバイダは GitHub（`https://token.actions.githubusercontent.com`）を受け入れ、条件を `assertion.repository == 'fujimon-0511/daw-app' && assertion.ref == 'refs/heads/main'` に絞る（6.4）
- デプロイ用のサービスアカウントに付ける権限：Cloud Run の更新（`roles/run.developer`）、イメージの登録（そのリポジトリへの `roles/artifactregistry.writer`）、実行用サービスアカウントとして動かす権限（実行用サービスアカウントへの `roles/iam.serviceAccountUser`）。GitHub のプロバイダからこのアカウントを使えるよう `roles/iam.workloadIdentityUser` を付ける
- 初回だけ、Cloud Run のサービスを手で作っておく（環境変数を登録するため。イメージは仮のものでよい）。`deploy.yml` は今の設定を読んで書き換えるので、サービスが無いと失敗する
- 通信の割り振り（トラフィック）は「最新のリビジョンに 100%」のままにする。特定のリビジョンに固定すると、新しく出した版に通信が向かない
- Vercel の本番 URL に Deployment Protection（ログインしないと見られない設定）をかけない。かけると動作確認（`/api/v1/health/db`）が 401 で失敗する

**Vercel 側で必要なこと**

- プロジェクトの Root Directory は `frontend` にする（6.5。違うと `deploy.yml` が止まって知らせる）。Git 連携はしない（2.3）
- 環境変数（4.1 の Next.js の表）を Production に登録する

**失敗の知らせ**：失敗は GitHub からメールで届く（6.1）。GitHub の Settings → Notifications → System → Actions で「失敗したワークフローだけ」のメールをオンにしておく（main に push した人、つまり PR をマージした人に届く）。

## 7. 毎日の片付けと容量確認（03 の未決事項）

GitHub Actions のスケジュール実行で **1 日 1 回、日本時間の朝 3 時**（`cron: "0 18 * * *"`、UTC で書く）に動かす。手で動かすこともできる（`workflow_dispatch`）。処理は Go の小さなコマンド（`backend/cmd/maintenance`）にまとめ、DB の扱い方をアプリ本体とそろえる。

| 順 | 行うこと | 対象 |
|---|---|---|
| 1 | 期限切れの更新用トークンを消す | `refresh_tokens` の `expires_at` が過ぎた行（03 の 4.4） |
| 2 | 期限切れのメール用トークンを消す | `email_tokens` の `expires_at` が過ぎた行（03 の 4.5） |
| 3 | 古いレート制限の行を消す | `rate_limits` の `window_start` が 1 日より前の行（03 の 4.6。書き込みのついでの片付けの取りこぼし分） |
| 4 | 容量を確かめる | DB の大きさ（`pg_database_size`）とテーブルごとの大きさをログに出す |
| 5 | **800MB を超えていたら Issue を作る** | 題名「DB の容量が 8 割を超えました」、ラベル `capacity-alert`。同じラベルの Issue が開いたままなら作らない（毎日増えないように） |

- ワークフローは `.github/workflows/maintenance.yml`（#144）。`deploy.yml` と同じく、変数 `DEPLOY_ENABLED` が `true` になるまで動かない。Issue を書く権限は、DB の接続先を持たない別のジョブにだけ付ける
- 1MB は 100 万バイトで数える。`DB_SIZE_ALERT_MB` が無ければ 800
- Issue は GitHub からメールで届く（リポジトリの持ち主が通知を受け取る設定にしておく）。届いたら 03 の 7章のとおり上限の値を下げるなどを考える
- 容量の正確な値は Neon の画面の数字を正とする（`pg_database_size` は目安）
- ジョブ自体が失敗したときも GitHub からメールが届く
- 確認されないまま古くなったアカウントは、ここでは **消さない**（14 の 4.5。曲を作っている人がいるため。同じアドレスで新しく登録され、曲が 0 曲のときだけ消す）
- 1 日 1 回 DB を起こすだけなので、Neon の計算時間はほとんど使わない
- 注意（[GitHub 公式](https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/events-that-trigger-workflows)）：スケジュール実行は混んでいると遅れることがある。また **公開リポジトリで 60 日間なにも更新が無いと、スケジュール実行が自動で止まる**。開発中は問題ないが、プレゼン後もしばらく公開を続けるなら、ときどき確認して止まっていれば再開する

## 8. ログと監視

| 何を | どこで見る | 保存期間 |
|---|---|---|
| Go のログ（slog の JSON。00 の 9章、中身は 13） | Cloud Run のログ画面 | 30 日（初期設定のまま） |
| Next.js のサーバー側のログ | Vercel のログ画面 | Vercel の Hobby の初期設定（短い。**要確認**） |
| CI・デプロイ・毎日の片付けの結果 | GitHub Actions の画面（失敗はメール） | GitHub の初期設定 |
| 費用 | Google Cloud の予算アラート（メール） | — |
| DB の容量 | 7章の Issue、Neon の画面 | — |

- エラー監視サービス（Sentry など）は MVP では入れない。デプロイ後の動作確認（6.1）と、デモの前のログ確認で補う。エラーに気づけないことが続いたら、S3 以降で Cloud Run のログをもとにした通知を足すことを考える
- ログにはパスワード・トークン・曲の中身を出さない（00 の 9章）。IP アドレスとユーザー ID は残るので、プライバシーポリシーに「30 日間ログに残る」と書く

### 8.1 health の呼び方（2026-12-30 決定、#103）

Neon の Free プランは **5 分使われないと止まり、動いている間だけ計算時間（月 100 CU 時間）を使う**（3章）。health が毎回 DB に問い合わせると、頻繁に呼ばれる probe のせいで DB が眠れず、無料枠を使い切るおそれがある。そこで呼び先を 2 つに分ける。

| 呼び先 | DB | 誰が・どのくらい呼ぶか |
|---|---|---|
| `/api/v1/health`（A-35） | **見ない** | Cloud Run の probe（起動の確認・動き続けているかの確認）。頻繁に呼んでよい |
| `/api/v1/health/db`（A-36） | 確かめる（2 秒で返事が無ければ 503） | デプロイ後の動作確認（6.1）、外部の監視（**30 分おき程度**）、デモ前に起こすとき（00 の 12章） |

- probe は Cloud Run から Go に直接届くので、Next.js が付ける合言葉（4.2）が無い。probe の設定の `httpHeaders` で合言葉を付ける（#68 の `deploy.yml` で設定する）。付けられないときは、起動の確認を TCP（Cloud Run の初期設定）にし、動き続けているかの確認は付けない（Go が落ちれば Cloud Run が作り直す）
- 外部の監視は Vercel の URL（`https://xxx.vercel.app/api/v1/health/db`）を呼ぶ。Next.js が合言葉を付けて Go に転送するので、合言葉を監視サービスに渡さずに済む
- 30 分おきに呼ぶと、DB はそのたびに起きて約 5 分動く。1 日 48 回 × 5 分 ＝ 約 4 時間、最小の大きさ（0.25 CU）で **月 30 CU 時間ほど**。無料枠（100）の中に収まる。間隔を短くするときはこの計算をやり直す

## 9. バックアップと復元

- Neon の Free プランは、**過去 6 時間以内の好きな時点に戻せる**（復元の履歴。[公式](https://neon.com/docs/introduction/plans)）。それより古い時点には戻せない
- 手動のバックアップ（スナップショット）は MVP では作らない。曲は利用者が MIDI 書き出し（F-23）で手元に残せる
- **プライバシーポリシーに書くこと（03 の 4.8 の未決事項）**：退会などで消したデータは、障害に備えた復元用の記録に **最大 6 時間** 残り、その後は消える。また、ログ（IP アドレス・ユーザー ID）は 30 日間残る（2026-12-29、#69 でプライバシーポリシーの 5 章に書いた）

### 9.1 外国の個人情報保護の制度の確認（2026-12-30、#84）

プライバシーポリシー 3 章の「制度を確かめたうえで」の根拠。個人情報保護委員会の公開資料を読んだ。

| 国 | 資料（調査の時点） | わかったこと |
|---|---|---|
| シンガポール | [外国制度（シンガポール共和国）](https://www.ppc.go.jp/enforcement/infoprovision/laws/offshore_report_singapore/)（2022 年 2 月） | 民間には個人情報保護法（PDPA）がある。APEC の CBPR に参加。警察などが情報の提出を求められる制度がある |
| アメリカ | [外国制度（アメリカ合衆国）](https://www.ppc.go.jp/enforcement/infoprovision/laws/offshore_report_america/)（2026 年 1 月） | 連邦には民間全体の包括的な法律が無く、分野や州ごとの法律がある。APEC とグローバルの CBPR に参加 |

- 会社の国：[Vercel Inc.](https://vercel.com/legal/privacy-policy)、[Neon（Databricks のグループ会社）](https://www.databricks.com/legal/privacynotice)はアメリカ（2026-12-30 確認）。Google もアメリカの会社（会社のページでは未確認）
- 資料は調査の時点のもの（シンガポールは古い）。使うサービスや地域を変えるとき、ポリシーを直すときに読み直す

## 10. 手元の開発環境（docker-compose）

00 の 11章の `docker-compose.yml` で次を起動する。

| サービス | イメージ・中身 | ポート |
|---|---|---|
| db | `postgres:18.7-alpine3.25` | 5432 |
| mailpit | Mailpit（送ったメールを受け止めて画面で見せる） | 1025（SMTP）、8025（画面） |
| backend | Go（起動時にマイグレーションを流す） | 8080 |
| frontend | Next.js（開発モード） | 3000 |

- 初めて起動したら、テストデータ（03 の 9章の `backend/testdata/seed.sql`）を入れるコマンドを用意する
- Google ログインは手元用の OAuth クライアントで試す（3章）
- 細かい起動手順は、実装のときに README とリポジトリの `CLAUDE.md` に書く

## 11. ライブラリのバージョンの記録（00 の 10章）

| 何を | どこに記録するか |
|---|---|
| Go のライブラリ | `backend/go.mod`・`go.sum`（正確な版が自動で記録される） |
| Go 本体の版 | `go.mod` の `go`・`toolchain` の行。CI と Dockerfile も同じ版にする |
| npm のライブラリ | `frontend/package-lock.json`（CI では `npm ci` で、この版のとおりに入れる） |
| Node.js の版 | `frontend/.nvmrc` と `package.json` の `engines` |
| Docker イメージ | `docker-compose.yml`・Dockerfile に版の番号まで書く（`latest` は使わない） |
| GitHub Actions の部品 | ワークフローに版を書く（Dependabot が更新する） |
| 手で上げるもの | govulncheck の版（`ci.yml`）と、golang・node・postgres のイメージの大きな版上げは Dependabot に任せず手で行い、`go.mod`・`.nvmrc`・`engines` と合わせる |

主なものの版は、S1 の初めに下の表に書き入れる（版を上げたらここも直す）。

| 区分 | 名前 | 版 |
|---|---|---|
| 言語 | Go | 1.27.5（2026-12-18、Issue #2） |
| 言語 | Node.js（LTS） | 26.15.1（2026-12-18、Issue #3） |
| DB | PostgreSQL | 18.7（Docker。Neon は 18） |
| フレームワーク | Echo／Next.js | Echo v5.5.0（2026-12-18、Issue #2）／Next.js 16.5.3（2026-12-18、Issue #3） |
| その他 | 00 の 10章の表のライブラリ | `go.mod`・`package.json` を見る |

## 12. 本番を作るときの準備（S2 の作業）

手で 1 回だけ行う作業。実際に行ったら、ここに日付を書いてチェックする。

- [ ] GitHub の公開リポジトリを作る。`.gitignore`、main のブランチ保護、Secret scanning・Push protection、Dependabot（5.1。**ここだけ S1 の初めに先に行う**）。Actions の Secrets・Variables（4.1）は S2
- [ ] Google Cloud：プロジェクト作成、カード登録、予算アラート（月 500 円）、Cloud Run・Artifact Registry をシンガポールで用意、Workload Identity 連携、サービスアカウント 2 つ（デプロイ用・実行用）
- [ ] Neon：プロジェクトをシンガポール（`aws-ap-southeast-1`）・PostgreSQL 18 で作成
- [ ] Vercel：プロジェクト作成（Git 連携なし）、地域 `sin1`、環境変数
- [ ] アプリ専用の Gmail：作成、2 段階認証、アプリパスワード
- [ ] Google ログイン：本番用と手元用の OAuth クライアント、同意画面を本番に切り替え
- [ ] 合言葉（4.2）・JWT の鍵を作って登録

## 13. 未決事項

- [ ] Vercel のログの保存期間、Instant Rollback で戻せる範囲（Hobby）→ S2 で本番を作るときに確認
- [ ] Google ログインの同意画面を本番にするとき、ブランドの確認（アプリ名・ロゴ）が要るか → S2 で確認
- [x] リポジトリを公開にするか → 2026-12-18 決定（公開にする。5.1）
- [x] 古い未確認アカウントを毎日の片付けで消すか → 14 の 4.5 で決定（消さない。7章に反映）
- [ ] カバレッジの対象範囲 → 17 テスト設計
- [ ] AI の応答時間に合わせたタイムアウト（Cloud Run・Vercel とも 60 秒で仮置き）→ 18 AI連携設計
