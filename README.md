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

> 準備中です。docker-compose を用意したら（Issue #4）、ここに手順を書きます。

### 必要なもの

- Docker（Docker Compose が使えるもの）
- Git

### 起動

```bash
# 1. 環境変数のファイルを作る（.env はコミットしない）
cp .env.example .env

# 2. 起動する
docker compose up
```

| 画面 | URL |
|---|---|
| アプリ | http://localhost:3000 |
| Go の API | http://localhost:8080 |
| Mailpit（送ったメールを見る画面） | http://localhost:8025 |

## 開発の決まり

- main へ直接 push せず、作業ブランチ（`feature/〇〇`・`fix/〇〇`・`docs/〇〇`）からプルリクエストを出します。CI が通ったら「Squash and merge」でマージします
- パスワードや鍵などの秘密の値は、リポジトリに置きません（`docs/design/16_infra-cicd.md` の 5.1）
- コードの書き方・テストの決まりは `CLAUDE.md` にあります

## 設計書

- 目次：`docs/design/README.md`
- 作業の引き継ぎメモ：`docs/handoff.md`
