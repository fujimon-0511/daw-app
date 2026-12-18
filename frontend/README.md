# frontend（Next.js）

画面のプログラム。フォルダの決まりは設計書 13 の 2.2、ルールはリポジトリの `CLAUDE.md` を見る。

Node.js の版は `.nvmrc` に書いてある。

| コマンド | すること |
|---|---|
| `npm ci` | ライブラリを `package-lock.json` のとおりに入れる |
| `npm run dev` | 手元で動かす（http://localhost:3000） |
| `npm run lint` | 書き方のチェック（ESLint） |
| `npm run typecheck` | 型のチェック（TypeScript） |
| `npm test` | 部品のテスト（Vitest） |
| `npm run build` | 本番用にビルドする |
