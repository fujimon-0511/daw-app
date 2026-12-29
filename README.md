# daw-app（作曲支援アプリ）

ブラウザだけで曲を作れる、初心者向けの作曲支援アプリです。
ピアノロールにメロディ・コード・ベース・ドラムの 4 パートを打ち込んで再生し、AI のアドバイスを受けながら曲を仕上げられます。

## 主な機能

- ピアノロールでの打ち込みと再生（4 パート固定、キー設定、音楽理論ガイド）
- ログイン（メールとパスワード、Google）と曲の保存・バージョン履歴
- 曲の公開（URL で共有して聞いてもらう）
- AI による曲のレビューと修正案（スプリント 3 以降）

## 構成

| 部分 | 使うもの | 置き場所（本番） |
|---|---|---|
| 画面 | Next.js（App Router）＋ TypeScript ＋ Tailwind CSS | Vercel |
| API | Go（Echo、クリーンアーキテクチャ） | Google Cloud Run |
| DB | PostgreSQL 17 | Neon |
| CI/CD | GitHub Actions | GitHub |

ブラウザは Next.js にだけつなぎ、`/api/*` は Next.js が Go へ転送します（`docs/design/00_architecture.md`）。

## フォルダ構成

```
daw-app/
  frontend/            Next.js（画面）
  backend/             Go（API）
  shared/              画面と Go で共通に使う定義
    song.schema.json     曲データのチェック（docs/design/01_song-data.md）
    music-codes.json     音域・ドラム・スケール・コード（docs/design/02_music-codes.md）
  api/                 API の定義（openapi.yaml）
  docs/                設計書・スプリントの振り返り
  .github/workflows/   CI/CD
  CLAUDE.md            AI（Claude Code）への指示書
```

## 手元での起動方法

`docker-compose.yml` で、DB（PostgreSQL）・Mailpit・Go・Next.js の 4 つを起動します（`docs/design/16_infra-cicd.md` の 10章）。

### 必要なもの

- Docker（Docker Compose が使えるもの）
- Git

### 起動

```bash
# 1. 環境変数のファイルを作る（.env はコミットしない）
cp .env.example .env
# 2. .env の POSTGRES_PASSWORD に、手元だけで使うパスワード（英数字）を入れる

# 3. 起動する（初回はイメージの取得とビルドで数分かかる）
docker compose up --build
```

| 画面 | URL |
|---|---|
| アプリ（Next.js） | http://localhost:3000 |
| Go の API（動いているかの確認） | http://localhost:8080/api/v1/health |
| Mailpit（送ったメールを見る画面） | http://localhost:8025 |

ポートは自分のパソコン（127.0.0.1）からだけ開けるようにしています。

### Next.js から Go に届くかの確認

`/api/*` の転送は S2 で作ります。それまでは、Next.js のコンテナから Go の health を呼んで確かめます。

```bash
docker compose exec frontend node -e "fetch(process.env.GO_API_URL + '/api/v1/health').then(r => r.text()).then(console.log)"
# {"status":"ok"} と出れば OK
```

### 止める・片付ける

```bash
docker compose down      # 止める（DB の中身は残る）
docker compose down -v   # DB の中身とコンテナ用の node_modules も消して、最初からやり直す
```

- Go のコードを変えたら `docker compose up --build backend` で作り直す。Next.js は保存すると自動で画面に反映される
- Next.js のコンテナは `frontend/` をそのまま使い、利用者番号 1000（WSL の最初の利用者と同じ）で動く。`node_modules` はコンテナ用のボリュームに、ビルドは `.next-docker/` に入れるので、手元の `node_modules`・`.next` とはぶつからない
- テストデータ（`backend/testdata/seed.sql`）を入れるコマンドは、曲の API を作るときに足します

### DB のテーブル（マイグレーション）

- テーブルを作る SQL は `backend/migrations/` にあります（設計書 03 の 8章）。手元では **Go の起動のたびに自動で流れる** ので、ふだんは何もしなくて大丈夫です
- 手で流す・全部戻すとき（全部戻すとテーブルとデータが消えます）：

```bash
cd backend
DATABASE_URL='postgres://app:<.env のパスワード>@localhost:5432/daw?sslmode=disable' go run ./cmd/migrate up
APP_ENV=local DATABASE_URL='postgres://app:<.env のパスワード>@localhost:5432/daw?sslmode=disable' go run ./cmd/migrate down
```

- 途中で失敗すると、DB の `schema_migrations` が「dirty（途中で止まった）」になり、次から流せなくなります。手元なら `docker compose down -v` で DB ごと作り直すのがかんたんです
- DB を使う Go のテストは、環境変数 `TEST_DATABASE_URL` があるときだけ動きます（CI では毎回動きます）。テーブルを消して作り直すので、ふだん使う `daw` とは別の DB を作って指定します

```bash
docker compose exec db createdb -U app daw_test
cd backend
TEST_DATABASE_URL='postgres://app:<.env のパスワード>@localhost:5432/daw_test?sslmode=disable' go test ./...
```

## 開発の決まり

- main へ直接 push せず、作業ブランチ（`feature/〇〇`・`fix/〇〇`・`docs/〇〇`）からプルリクエストを出します。CI が通ったら「Squash and merge」でマージします
- パスワードや鍵などの秘密の値は、リポジトリに置きません（`docs/design/16_infra-cicd.md` の 5.1）
- コードの書き方・テストの決まりは `CLAUDE.md` にあります

## 設計書

- 目次：`docs/design/README.md`
- 作業の引き継ぎメモ：`docs/handoff.md`
