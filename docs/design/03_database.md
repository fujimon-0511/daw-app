# 03 データ設計（ER図・テーブル定義）

| 項目 | 内容 |
|---|---|
| 状態 | 確定（2026-12-11） |
| 対応要件 | F-05・F-06 ログイン／F-07・F-08 保存／F-09 バージョン履歴／F-10 公開URL／N-01 パスワード／N-03 権限／N-05 レート制限／N-07・N-08 AI回数制限／N-14 利用規約／F-27 退会 |
| 関連 | 00 アーキテクチャ設計（6章 DBアクセス方式）、01 曲データ定義、14 認証・権限設計、18 AI連携設計、19 学習ページ設計 |

## 1. 方針

| 決定事項 | 採用 | 理由 |
|---|---|---|
| ID | **UUIDv7**（Go で作る） | 推測されにくいので、曲のIDをそのまま公開URLに使える。作成順に並ぶので、ランダムなUUID（v4）より検索が速い |
| 削除 | **物理削除**（本当に消す） | しくみが単純。消したデータが残らないのでプライバシー面も安心。画面で「元に戻せません」と確認を出す |
| バージョン履歴 | **手動保存＋AIレビューの前後に自動**、1曲 **20件** まで | 「AIレビュー前」の状態を残し忘れない。超えたら古い順に消して容量を守る |
| 曲数の上限 | **1人50曲** まで | DBの無料枠（1GB）に収めるため（7章の見積もり） |
| 曲の中身 | `songs.data`（JSONB）に 01 のJSONを丸ごと保存 | 01・00 で決定済み。JSONの中身をSQLで検索しない |
| 同時編集の上書き防止 | 更新番号（`revision`）で確かめる（楽観ロック） | 01 の 5章で「03で決める」とした事項。4.2 で定義 |
| テーブルの作成・変更 | golang-migrate の SQLファイル（`backend/migrations/`） | 00 の 6章で決定済み。GORM の AutoMigrate は使わない |

## 2. テーブル一覧

| No | テーブル | 内容 | 使い始める時期 | この設計書で決める深さ |
|---|---|---|---|---|
| T-01 | users | ユーザー | S2 | 詳しく |
| T-02 | songs | 曲（管理用の情報＋曲データJSON） | S1〜S2 | 詳しく |
| T-03 | song_versions | 曲のバージョン履歴 | S2〜S3 | 詳しく |
| T-04 | refresh_tokens | 更新用トークン（ログイン状態の延長） | S2 | 詳しく |
| T-05 | email_tokens | メール認証・パスワード再設定のトークン | S2（F-06） | 詳しく |
| T-06 | rate_limits | レート制限・ログイン試行回数の記録 | S2 | 詳しく |
| T-07 | ai_usages | AIの利用記録（回数制限・予算管理） | S3 | 形だけ（細かい列は 18 で追加） |
| — | AIレビュー結果の保存 | 保存するかどうかも含めて 18 で決める | S3 | 18 AI連携設計 |
| — | YouTube 検索結果のキャッシュ | 学習ページ用 | S4 | 19 学習ページ設計 |

テンプレート（F-16、Could）は、ユーザーが作るものではないので DB に入れず、`shared/` のJSONファイルとして持つ予定（作る時期に決める）。

## 3. ER図

```mermaid
erDiagram
  users ||--o{ songs : "作る（最大50曲）"
  songs ||--o{ song_versions : "履歴を持つ（最大20件）"
  users ||--o{ refresh_tokens : "ログイン中の端末ごとに持つ"
  users ||--o{ email_tokens : "メール確認・再設定で使う"
  users |o--o{ ai_usages : "AIを使った記録"

  users {
    uuid id PK
    varchar email UK
    varchar password_hash "Googleだけの人はNULL"
    varchar google_sub UK "メールだけの人はNULL"
    varchar display_name
    timestamptz email_verified_at
    timestamptz created_at
    timestamptz updated_at
  }
  songs {
    uuid id PK
    uuid user_id FK
    varchar title
    varchar description
    jsonb data "01の曲データ"
    integer revision "更新番号"
    boolean is_public
    timestamptz published_at
    timestamptz created_at
    timestamptz updated_at
  }
  song_versions {
    uuid id PK
    uuid song_id FK
    varchar kind
    varchar label
    jsonb data
    timestamptz created_at
  }
  refresh_tokens {
    uuid id PK
    uuid user_id FK
    char token_hash UK
    uuid family_id
    timestamptz expires_at
    timestamptz used_at
    timestamptz created_at
  }
  email_tokens {
    uuid id PK
    uuid user_id FK
    varchar purpose
    char token_hash UK
    timestamptz expires_at
    timestamptz used_at
    timestamptz created_at
  }
  ai_usages {
    uuid id PK
    uuid user_id FK "退会してもNULLで残す"
    varchar feature
    varchar status
    timestamptz created_at
  }
  rate_limits {
    varchar key PK
    timestamptz window_start PK
    integer count
  }
```

`rate_limits` は他のテーブルとつながらない（IPアドレスなど、ユーザー以外の単位でも数えるため）。

## 4. テーブル定義

### 共通のルール

| ルール | 内容 |
|---|---|
| 名前 | テーブル名は英小文字の複数形、列名は英小文字＋`_`（スネークケース） |
| 主キー | `id`（UUIDv7）。Go の `github.com/google/uuid` の `NewV7()` で作り、INSERT のときに渡す |
| 日時 | すべて `timestamptz`（タイムゾーン付き）で、UTC で保存する。画面で日本時間に直す（00 の 3.2） |
| 作成・更新日時 | `created_at` は DB の初期値 `now()`。`updated_at` は **DBのトリガー** で自動更新する（下の補足） |
| 文字列 | `varchar(n)` で上限を決める（n は文字数）。`NULL` を許すのは「値が無いこと」に意味があるときだけ |
| 決まった値だけを持つ列 | `varchar` ＋ `CHECK` 制約で許す値を決める（PostgreSQL の ENUM 型は使わない。値を後から足しやすいため） |
| 外部キー | 親を消したら子も消す（`ON DELETE CASCADE`）。例外は ai_usages（4.7） |
| 削除 | 物理削除。`deleted_at` 列は作らない |

**updated_at をトリガーにする理由（GORM＋ネイティブSQL併用の弱点の補い）**
GORM は `updated_at` を自動で入れてくれるが、ネイティブSQL で更新したときは入らない。書き忘れると「更新日時が古いまま」になり、マイページの並び順が狂う。DB側のトリガーにすれば、どちらの方法で更新しても必ず入る。

### 4.1 T-01 users（ユーザー）

| 列 | 型 | NULL | 初期値 | 制約 | 説明 |
|---|---|---|---|---|---|
| id | uuid | × | — | 主キー | ユーザーID |
| email | varchar(254) | × | — | 一意。小文字のみ（CHECK） | メールアドレス。**保存前に小文字にそろえる**（`Taro@…` と `taro@…` を同じ人とみなすため） |
| password_hash | varchar(60) | ○ | — | — | bcrypt のハッシュ（N-01）。Googleログインだけの人は NULL |
| google_sub | varchar(255) | ○ | — | 一意 | Google アカウントのID（Google が返す `sub`）。メール登録だけの人は NULL |
| display_name | varchar(30) | × | — | 1〜30文字 | 表示名。公開曲のページに作者名として出す（メールアドレスは出さない） |
| email_verified_at | timestamptz | ○ | — | — | メール確認が済んだ日時（F-06）。Googleログインの人は登録時に入れる |
| terms_version | varchar(20) | ○ | — | — | 同意した利用規約・プライバシーポリシーの版（例：`2026-12-20`）。NULL は「まだ同意していない」（Google で初めて来て、S-13 で同意する前。14 の 5.3） |
| terms_agreed_at | timestamptz | ○ | — | — | 利用規約・プライバシーポリシーに同意した日時。terms_version と一緒に NULL／値あり になる |
| created_at | timestamptz | × | now() | — | 登録日時 |
| updated_at | timestamptz | × | now() | — | 更新日時（トリガー） |

- **CHECK：`password_hash` か `google_sub` のどちらかは必ずある**（ログインする方法が無いユーザーを作らない）
- **CHECK：`terms_version` と `terms_agreed_at` は、両方 NULL か両方あり**（2026-12-18、14 の 5.3 の決定により NULL を許す形に変更）
- **利用規約への同意の記録（N-14）**：登録するとき（Googleログインで初めて来たときも）に同意してもらい、版と日時を残す。規約を書き換えて版を上げたら、ログインしたときに `terms_version` が古い人へもう一度同意を求める（同意するまで編集画面に進めない）。今の版の番号は環境変数 `TERMS_VERSION` で持つ
- **メール確認が済んでいないアカウント**：他人のメールアドレスで先に登録されると、本人がそのアドレスで登録できなくなる（email は重複できないため）。そこで、`email_verified_at` が NULL のまま **24時間** を過ぎたアカウントは、同じメールアドレスで新しく登録されたときに消して作り直す。**ただし曲が 1 曲以上あれば作り直さず**「登録済み」と案内する（確認前に作った曲を消さないため。本当の持ち主はパスワード再設定で取り戻せる。2026-12-18 決定、流れは 14 の 4.5）。メール認証（F-06）を作る S2 より前は、この問題は起きない（開発者だけが使うため）
- 同じメールアドレスでメール登録と Google ログインの両方をしたときに1人にまとめるか（アカウントの連携）は 14 認証・権限設計で決める。どちらでも、この表の形のまま対応できる → 2026-12-18 に「自動で結びつけない」と決定（14 の 2.3）
- 表示名の決め方（登録画面で入力する／Google の名前を初期値にする など）は 07 画面項目定義・14 で決める

### 4.2 T-02 songs（曲）

| 列 | 型 | NULL | 初期値 | 制約 | 説明 |
|---|---|---|---|---|---|
| id | uuid | × | — | 主キー | 曲ID。公開URL（例：`/s/{id}`）にも使う |
| user_id | uuid | × | — | 外部キー → users.id（CASCADE） | 曲の持ち主 |
| title | varchar(50) | × | — | 1〜50文字 | 曲名。新規作成時は「無題の曲」 |
| description | varchar(200) | × | `''` | 0〜200文字 | 曲の説明。公開ページとSNS共有で表示する |
| data | jsonb | × | — | — | 曲データ（01 のJSON）。チェック V-01〜V-09 は Go で行う |
| revision | integer | × | 1 | 1以上 | 更新番号。**曲データ（data）を保存するたびに1増やす** |
| is_public | boolean | × | false | — | true なら公開URLで誰でも聴ける（F-10） |
| published_at | timestamptz | ○ | — | — | 公開にした日時。非公開に戻したら NULL |
| created_at | timestamptz | × | now() | — | 作成日時 |
| updated_at | timestamptz | × | now() | — | 更新日時（トリガー）。マイページの並び順に使う |

**索引（検索を速くするためのしおり）**

| 索引 | 列 | 使う場面 |
|---|---|---|
| idx_songs_user_updated | (user_id, updated_at DESC) | マイページの曲一覧（自分の曲を新しい順に） |

公開ページは主キー（id）で探すので、追加の索引はいらない。

**更新番号（revision）で上書き事故を防ぐしくみ**

同じ曲を2つのタブで開いて両方で編集すると、後から保存した方が先の内容を黙って消してしまう。これを防ぐ。

1. 画面は曲を読み込んだときの `revision`（例：5）を覚えておく
2. 保存するとき、`revision: 5` を一緒に送る
3. Go は「id が一致 **かつ** 持ち主が本人 **かつ** revision が 5」の行だけを更新し、revision を 6 にする
4. 更新できた行が 0 件なら、他のタブが先に保存している → `409 Conflict`（エラーコード `SONG_CONFLICT`）を返す
5. 画面は「別の画面で更新されています。最新を読み込みますか？」と出す（文言は 15、動きは 09 で決める）

```sql
UPDATE songs
SET data = ?, revision = revision + 1
WHERE id = ? AND user_id = ? AND revision = ?;
```

- 曲名・説明・公開設定の変更では revision を **増やさない**。マイページで公開設定を変えただけで、開いている編集画面の自動保存が失敗しないようにするため（これらは1項目ずつの小さな変更なので、後から保存した方が勝ちでよい）
- 持ち主の確認（`user_id = ?`）を WHERE に必ず入れる（N-03）。条件に合わない曲は、存在しても「見つからない（404）」として返し、他人の曲があるかどうかも教えない

**曲数の上限（50曲）の確かめ方**

新規作成のときは、1つのトランザクション（まとめて成功・失敗させる処理）の中で次を行う。

1. `SELECT ... FROM users WHERE id = ? FOR UPDATE` で、そのユーザーの行をロックする（同時に2つ作られて51曲になるのを防ぐ）
2. 曲の数を数え、50以上ならエラー `SONG_LIMIT_EXCEEDED`
3. 曲を INSERT する

**公開ページで見せてよいもの**

公開曲の視聴ページ（S-04）は、`is_public = true` の曲だけを返す。返すのは「曲名・説明・曲データ・作者の表示名・公開日時」だけ。非公開の曲は、存在しても 404 にする。

### 4.3 T-03 song_versions（バージョン履歴）

| 列 | 型 | NULL | 初期値 | 制約 | 説明 |
|---|---|---|---|---|---|
| id | uuid | × | — | 主キー | 履歴ID |
| song_id | uuid | × | — | 外部キー → songs.id（CASCADE） | どの曲の履歴か。曲を消すと履歴も消える |
| kind | varchar(20) | × | — | 下の表の値のみ | 履歴を作ったきっかけ |
| label | varchar(50) | × | — | 1〜50文字 | 画面に出す名前（例：「AIレビュー前」、ユーザーが付けた名前） |
| data | jsonb | × | — | — | その時点の曲データ（01 のJSONを丸ごと） |
| created_at | timestamptz | × | now() | — | 作成日時 |

**kind（きっかけ）の値**

| kind | いつ作るか | label の初期値 |
|---|---|---|
| manual | ユーザーが「バージョンを保存」を押したとき | ユーザーが入力（空なら「保存したバージョン」） |
| before_ai | AIレビューを頼んだとき（レビュー前の状態） | AIレビュー前 |
| after_ai | AIの修正案を反映したとき | AI修正の反映後 |
| before_restore | 古いバージョンに戻す直前（戻す前の状態を残す） | 戻す前 |

- **自動保存では履歴を作らない**（数秒ごとに作ると容量がすぐ足りなくなるため）
- 直前の履歴と曲データがまったく同じなら作らない（同じものが並ばないように）
- **1曲20件まで**。新しく作ったら、同じトランザクションの中で21件目以降（古い順）を消す。手動で名前を付けたものも消す対象（画面で「20件を超えると古いものから消えます」と伝える）
- 持ち主の確認は、songs と結合して `songs.user_id` で行う（この表に user_id は持たない）
- 「比べる」（差分の表示）は画面で行う。DB は2つのバージョンの data を返すだけ
- AIレビューの何回目の反映で after_ai を作るかなどの細かい決まりは 18 AI連携設計で決める

| 索引 | 列 | 使う場面 |
|---|---|---|
| idx_song_versions_song_created | (song_id, created_at DESC) | 履歴の一覧、21件目以降の削除 |

### 4.4 T-04 refresh_tokens（更新用トークン）

00 の 4章で決めた「更新用トークン」をDBで管理する表。

| 列 | 型 | NULL | 初期値 | 制約 | 説明 |
|---|---|---|---|---|---|
| id | uuid | × | — | 主キー | |
| user_id | uuid | × | — | 外部キー → users.id（CASCADE） | 誰のトークンか |
| token_hash | char(64) | × | — | 一意 | トークンの **SHA-256 ハッシュ**（16進数64文字）。トークンそのものは保存しない |
| family_id | uuid | × | — | — | 同じログインから取り替えで続く「家族」の番号。ログインのたびに新しく作る |
| expires_at | timestamptz | × | — | — | 有効期限（発行から30日） |
| used_at | timestamptz | ○ | — | — | 取り替えに使った日時。NULL ならまだ使える |
| created_at | timestamptz | × | now() | — | 発行日時 |

**bcrypt ではなく SHA-256 にする理由**：パスワードと違い、トークンは十分に長いランダムな文字列なので総当たりで当てられない。SHA-256 なら同じ値から同じハッシュが出るので、DBで直接探せる（bcrypt は毎回結果が変わり、探せない）。

**盗まれたトークンに気づくしくみ**

1. 更新のとき、送られたトークンのハッシュで行を探す
2. `used_at` が NULL → 正常。`used_at` に今の時刻を入れ、同じ `family_id` で新しいトークンを発行する
3. `used_at` が入っている（＝**一度使ったトークンがまた使われた**）→ 盗まれた疑いがあるので、その `family_id` のトークンをすべて消し、再ログインさせる
   - ただし、取り替えから **10秒以内** の再利用は、2つのタブがほぼ同時に更新しただけとみなし、家族ごとの削除はしない（細かい扱いは 14 で決める）

| 削除するとき | 消す行 |
|---|---|
| ログアウト | その端末の family_id の行すべて |
| パスワード変更・不正利用の疑い | そのユーザーの行すべて |
| 期限切れの片付け | そのユーザーがログインしたときに、そのユーザーの期限切れの行（定期的にまとめて消す方法は 16 で検討） |

| 索引 | 列 | 使う場面 |
|---|---|---|
| （一意制約） | token_hash | 更新のときにトークンを探す |
| idx_refresh_tokens_user | user_id | ユーザーのトークンをまとめて消す |
| idx_refresh_tokens_family | family_id | 家族ごとに消す |

### 4.5 T-05 email_tokens（メール認証・パスワード再設定）

F-06（Should、S2）で使う。メールで送るリンクに入れるトークンを管理する。

| 列 | 型 | NULL | 初期値 | 制約 | 説明 |
|---|---|---|---|---|---|
| id | uuid | × | — | 主キー | |
| user_id | uuid | × | — | 外部キー → users.id（CASCADE） | |
| purpose | varchar(20) | × | — | `verify_email` / `reset_password` | 何のためのトークンか |
| token_hash | char(64) | × | — | 一意 | SHA-256 ハッシュ（4.4 と同じ理由） |
| expires_at | timestamptz | × | — | — | 有効期限（メール確認24時間、パスワード再設定1時間。14 の 1章で確定） |
| used_at | timestamptz | ○ | — | — | 使った日時。**1回使ったら無効** |
| created_at | timestamptz | × | now() | — | |

- 同じ目的のトークンを新しく発行したら、そのユーザーの古い未使用トークンは消す（最新のメールのリンクだけが使える）

### 4.6 T-06 rate_limits（レート制限・ログイン試行回数）

00 の 9章で「Cloud Run が複数台に増えても回数を共有するため、DBに記録する」と決めた表。決まった時間の枠ごとに回数を数える（固定ウィンドウ方式）。

| 列 | 型 | NULL | 初期値 | 制約 | 説明 |
|---|---|---|---|---|---|
| key | varchar(200) | × | — | 主キー（2列で） | 何を数えるか（下の例） |
| window_start | timestamptz | × | — | 主キー（2列で） | 時間の枠の始まり（例：1分枠なら 13:05:00） |
| count | integer | × | 1 | 1以上 | その枠の中での回数 |

**key の例**

| key | 数えるもの |
|---|---|
| `login:ip:203.0.113.5` | あるIPアドレスからのログインの試行 |
| `login:email:{メールアドレスのSHA-256}` | あるメールアドレスへのログインの試行（メールアドレスはそのまま保存しない） |
| `register:ip:203.0.113.5` | 新規登録 |
| `reset:email:{SHA-256}` | パスワード再設定メールの送信 |

1回の操作で、次のSQLを1回だけ実行する（行が無ければ作り、あれば1足して、今の回数を受け取る）。

```sql
INSERT INTO rate_limits (key, window_start, count)
VALUES (?, ?, 1)
ON CONFLICT (key, window_start)
DO UPDATE SET count = rate_limits.count + 1
RETURNING count;
```

- 返ってきた回数が上限を超えたら `429 Too Many Requests` を返す。上限の回数・枠の長さは 13 共通設計で決める
- **DBで数えるのは、ログイン・登録・メール送信・AI など「狙われやすく、回数の少ない操作」だけ** にする。全APIで数えるとDBへの書き込みが増え、無料枠を圧迫するため。それ以外のAPIの連打対策は、各サーバーのメモリで数える簡易な方法にする（13で決める）
- 古い枠の行は、この書き込みのついでに **100回に1回**、1日より古いものを消す

### 4.7 T-07 ai_usages（AIの利用記録）

S3（N-07・N-08）で使う。ここでは形だけ決め、モデル名・トークン数・料金などの列は 18 AI連携設計で追加する。

| 列 | 型 | NULL | 初期値 | 制約 | 説明 |
|---|---|---|---|---|---|
| id | uuid | × | — | 主キー | |
| user_id | uuid | ○ | — | 外部キー → users.id（**SET NULL**） | 使った人 |
| feature | varchar(20) | × | — | `review` / `melody` | どのAI機能か（F-11 レビュー／F-13 メロディ生成） |
| status | varchar(20) | × | — | `pending` / `succeeded` / `failed` | AIの呼び出しの結果 |
| created_at | timestamptz | × | now() | — | 使った日時 |

- ユーザーが消えても行を残す（`ON DELETE SET NULL`）。**アプリ全体の今月の回数**（N-08、予算を守るため）を正しく数え続けるため
- 「1人1日5回」の「1日」は **日本時間の0時区切り** で数える（UTCで区切ると朝9時にリセットされ、利用者にわかりにくいため）
- 同時に2回押されて6回目が通ってしまうのを防ぐため、4.2 と同じく users の行をロックしてから数え、`pending` の行を先に入れてから AI を呼ぶ
- 失敗したときに回数に数えるかは 18 で決める

| 索引 | 列 | 使う場面 |
|---|---|---|
| idx_ai_usages_user_created | (user_id, created_at) | 本人の今日の回数 |
| idx_ai_usages_created | created_at | アプリ全体の今月の回数 |

### 4.8 退会（アカウント削除）したときのデータ

退会（F-27、要件定義書に 2026-12-11 追加）は、**users の行を1つ消すだけ** で行う。外部キーの設定により、関係するデータは DB が自動で片付ける。

| テーブル | 退会したとき | 理由 |
|---|---|---|
| users | 消す | — |
| songs | 自動で消える（CASCADE） | 公開中の曲も消え、公開URLは 404 になる |
| song_versions | 自動で消える（曲と一緒に） | — |
| refresh_tokens | 自動で消える | すべての端末でログアウトされる |
| email_tokens | 自動で消える | — |
| ai_usages | 残す（user_id を NULL にする） | 誰の記録かはわからなくなる。アプリ全体の今月の回数を正しく数えるため |
| rate_limits | そのまま（1日で自然に消える） | ユーザーとつながっていない。メールアドレスはハッシュでしか持たない |

- 退会の前に **本人確認をやり直す**（パスワードの入力、Google の人は Google でもう一度ログイン）。ログインしたまま席を離れたすきに消されるのを防ぐため。流れは 14 で決める
- **消したデータは元に戻せない**（物理削除のため）。画面で「すべての曲が消え、元に戻せません」と確認を出す
- 同じメールアドレスで、すぐにまた登録できる（users の行が無くなるため）
- Neon のバックアップ（過去の時点に戻す機能）には、しばらく古いデータが残る。プライバシーポリシーにこのことを書く（残る期間は 16 で Neon の設定を確認する）

## 5. 機能とテーブルの対応（CRUD表）

C＝作る、R＝読む、U＝更新、D＝消す

| 機能 | users | songs | song_versions | refresh_tokens | email_tokens | rate_limits | ai_usages |
|---|---|---|---|---|---|---|---|
| 新規登録（F-05） | C | | | C | C | C U | |
| ログイン（F-05） | R | | | C D | | C U | |
| トークン更新 | | | | R U C D | | | |
| ログアウト | | | | D | | | |
| メール確認・再設定（F-06） | R U | | | D | C R U D | C U | |
| マイページの曲一覧（F-07） | | R | | | | | |
| 曲の新規作成（F-07） | R（ロック） | C R | | | | | |
| 曲の読み込み（F-07） | | R | | | | | |
| 保存・自動保存（F-07・F-08） | | U | | | | | |
| 曲の削除（F-07） | | D | D（自動） | | | | |
| 曲名・説明・公開設定の変更（F-10） | | U | | | | | |
| 公開曲の視聴（F-10） | R（表示名） | R | | | | | |
| バージョンの保存・一覧・比較（F-09） | | R | C R D | | | | |
| 古いバージョンに戻す（F-09） | | U | C R D | | | | |
| AIレビュー（F-11・F-12） | R（ロック） | R U | C D | | | C U | C U R |
| 利用規約への再同意（N-14） | R U | | | | | | |
| 退会（F-27） | R D | D（自動） | D（自動） | D（自動） | D（自動） | | U（自動でNULLに） |

## 6. 主な検索のSQL（ネイティブSQL）

00 の 6章のとおり、一覧や集計はネイティブSQLで書き、`.sql` ファイルに分けて置く。

**マイページの曲一覧**（曲データ `data` は大きいので読まない）

```sql
-- マイページ：自分の曲を更新日時の新しい順に返す
SELECT id, title, is_public, published_at, created_at, updated_at
FROM songs
WHERE user_id = ?
ORDER BY updated_at DESC;
```

最大50曲なので、ページ分け（ページネーション）はしない。

**本人の今日のAI利用回数**（S3）

```sql
-- AI：本人の今日（日本時間）の利用回数。? は日本時間の今日0時をUTCに直した値
SELECT count(*) FROM ai_usages
WHERE user_id = ? AND created_at >= ? AND status <> 'failed';
```

## 7. 容量の見積もり（Neon 無料枠 1GB）

Neon の無料プランの容量は **1プロジェクトあたり 1GB**（2026-12-11 に [Neon の公式FAQ](https://neon.com/faqs/free-plan-limits-and-quotas) で確認）。超えると書き込みができなくなる。

| 項目 | 見積もり |
|---|---|
| 音符1個 | 約80バイト（01 の形のJSON） |
| ふつうの曲（16小節・約300音符） | 約25KB |
| ふつうの使い方の1人分（10曲 × 曲本体＋履歴10件） | 10 × 11 × 25KB ＝ 約2.8MB |
| → 1GBに入る人数 | **約300人**（索引などの分を引いた目安） |
| 理論上の最大の1人分（50曲 × 21件 × 512KB） | 約540MB（実際にはまず起きない） |

- 大きなJSONは PostgreSQL が自動で圧縮して保存する（TOAST）ので、実際はこれより小さくなる見込み
- 対策：容量を監視し、**8割（800MB）を超えたら通知** する（16 環境・デプロイ設計）。足りなくなりそうなら、曲数・履歴の上限を下げる
- 上限の値（50曲・20件）は **環境変数で変えられるようにする**（`MAX_SONGS_PER_USER`、`MAX_VERSIONS_PER_SONG`）。コードを直さずに調整できるようにするため

## 8. マイグレーション（テーブル作成のSQL）

`backend/migrations/` に、golang-migrate の決まりの名前で置く（`番号_内容.up.sql` で作る、`.down.sql` で戻す）。S2 までに必要な T-01〜T-06 を最初のファイルで作り、T-07 は S3 で別のファイルとして足す。

**実装（2026-12-29、#54）**：`backend/migrations/000001_init.{up,down}.sql` に下の SQL をそのまま置き、Go のプログラムに埋め込んだ。流し方は `go run ./cmd/migrate up`（全部戻すのは `down`。本番では断る）。手元は Go の起動のたびに自動で流れ、本番はデプロイの前に Actions から流す（16 の 6.1）。CI では毎回、postgres:18 で「流す → 全部戻す → もう一度流す」と制約（大文字のメール・ログイン方法の無いユーザー・規約の片方だけ・決められていない kind の拒否、`updated_at` の自動更新、退会で曲が消える）を確かめる（`internal/infrastructure/persistence/db_test.go`）。

```sql
-- 000001_init.up.sql

-- updated_at を自動で入れる関数
CREATE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE users (
  id                uuid         PRIMARY KEY,
  email             varchar(254) NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash     varchar(60),
  google_sub        varchar(255) UNIQUE,
  display_name      varchar(30)  NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 30),
  email_verified_at timestamptz,
  terms_version     varchar(20),
  terms_agreed_at   timestamptz,
  created_at        timestamptz  NOT NULL DEFAULT now(),
  updated_at        timestamptz  NOT NULL DEFAULT now(),
  CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL),
  CHECK ((terms_version IS NULL) = (terms_agreed_at IS NULL))
);
CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE songs (
  id           uuid         PRIMARY KEY,
  user_id      uuid         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title        varchar(50)  NOT NULL CHECK (char_length(title) BETWEEN 1 AND 50),
  description  varchar(200) NOT NULL DEFAULT '',
  data         jsonb        NOT NULL,
  revision     integer      NOT NULL DEFAULT 1 CHECK (revision >= 1),
  is_public    boolean      NOT NULL DEFAULT false,
  published_at timestamptz,
  created_at   timestamptz  NOT NULL DEFAULT now(),
  updated_at   timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX idx_songs_user_updated ON songs (user_id, updated_at DESC);
CREATE TRIGGER trg_songs_updated_at BEFORE UPDATE ON songs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE song_versions (
  id         uuid        PRIMARY KEY,
  song_id    uuid        NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  kind       varchar(20) NOT NULL CHECK (kind IN ('manual', 'before_ai', 'after_ai', 'before_restore')),
  label      varchar(50) NOT NULL CHECK (char_length(label) BETWEEN 1 AND 50),
  data       jsonb       NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_song_versions_song_created ON song_versions (song_id, created_at DESC);

CREATE TABLE refresh_tokens (
  id         uuid        PRIMARY KEY,
  user_id    uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash char(64)    NOT NULL UNIQUE,
  family_id  uuid        NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_refresh_tokens_user ON refresh_tokens (user_id);
CREATE INDEX idx_refresh_tokens_family ON refresh_tokens (family_id);

CREATE TABLE email_tokens (
  id         uuid        PRIMARY KEY,
  user_id    uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    varchar(20) NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  token_hash char(64)    NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_email_tokens_user ON email_tokens (user_id);

CREATE TABLE rate_limits (
  key          varchar(200) NOT NULL,
  window_start timestamptz  NOT NULL,
  count        integer      NOT NULL DEFAULT 1 CHECK (count >= 1),
  PRIMARY KEY (key, window_start)
);
```

```sql
-- 000001_init.down.sql（作ったものを逆の順番で消す）
DROP TABLE rate_limits;
DROP TABLE email_tokens;
DROP TABLE refresh_tokens;
DROP TABLE song_versions;
DROP TABLE songs;
DROP TABLE users;
DROP FUNCTION set_updated_at();
```

```sql
-- 000002_ai_usages.up.sql（S3で追加。列は 18 で追加・確定する）
CREATE TABLE ai_usages (
  id         uuid        PRIMARY KEY,
  user_id    uuid        REFERENCES users(id) ON DELETE SET NULL,
  feature    varchar(20) NOT NULL CHECK (feature IN ('review', 'melody')),
  status     varchar(20) NOT NULL CHECK (status IN ('pending', 'succeeded', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_ai_usages_user_created ON ai_usages (user_id, created_at);
CREATE INDEX idx_ai_usages_created ON ai_usages (created_at);
```

```sql
-- 000002_ai_usages.down.sql
DROP TABLE ai_usages;
```

戻すときは新しい番号から順に戻す（000002 → 000001）。ai_usages が users を参照しているため、逆の順番では users を消せない。

**動作確認（2026-12-11）**：上のSQLを Docker の PostgreSQL 17 で実行し、次を確かめた。テーブルの作成と削除、更新番号の加算、`updated_at` の自動更新、レート制限の回数の加算（1 → 2）、ログイン方法の無いユーザー・大文字を含むメールアドレス・決められていない kind の拒否、退会（ユーザー削除）で曲が消え、ai_usages は user_id が NULL になって残ること、000002 → 000001 の順に戻せること。

2026-12-18：規約の 2 列を NULL を許す形に変えたあとも、同意前の Google の人（2 列とも NULL）を作れること、片方だけ NULL の行は拒否されることを確かめた。

**PostgreSQL 18 への変更（2026-12-30、#116）**：本番の Neon が 18 で作られたため、手元・CI も 18 にそろえた。上の確認は CI の Go のテスト（`db_test.go`）で 18 でも通ることを確かめている。

**GORM の注意**：Go の構造体には `gorm:"type:uuid;primaryKey"` などを付けるが、テーブルは上のSQLで作る。GORM の `DeletedAt`（論理削除の型）は使わない。

## 9. テストデータ

開発環境（Docker の PostgreSQL）には、次を入れるSQLを用意する（`backend/migrations/` とは別の `backend/testdata/seed.sql`。本番には入れない）。

| データ | 内容 | 使い道 |
|---|---|---|
| テストユーザー2人 | メール登録の人、Googleログインの人 | 他人の曲を触れないことの確認（N-03） |
| 曲 | 空の曲、ふつうの曲、上限ぎりぎりの曲（1000音符×4パート） | 表示・保存・速さの確認 |
| 公開曲 | 1曲 | 公開ページの確認 |

## 10. 未決事項

- [x] ~~同じメールアドレスのメール登録と Google ログインを1人にまとめるか~~ → 14 の 2.3 で決定（自動で結びつけず、案内する）
- [x] ~~表示名の決め方~~ → 14 の 2.2 で決定（メールの人は S-07 で入力、Google の人は Google の名前を初期値にして S-13 で直せる。欄の細かい決まりは 07）
- [x] ~~メール確認・パスワード再設定トークンの有効期限の確定、同時更新の10秒猶予の扱い~~ → 14 の 1章・3.3 で決定（24時間・1時間。猶予の間は新しいトークンを出さずに「更新済み」と返す）
- [x] ~~レート制限の回数・時間の枠~~ → 13 の 7章で決定（4.6 の `reset:email` は `mail:email` にまとめた）
- [x] ~~期限切れトークン・古いレート制限の行の定期的な片付け方法、容量の監視と通知~~ → 16 の 7章で決定（GitHub Actions で 1 日 1 回片付け、800MB を超えたら Issue を自動作成）
- [ ] ai_usages の追加列（モデル名・トークン数・料金）、失敗を回数に数えるか、AIレビュー結果を保存するか → 18 AI連携設計
- [ ] YouTube 検索結果のキャッシュの表 → 19 学習ページ設計
- [x] ~~退会の前の本人確認の流れ、未確認アカウント（24時間）を作り直す流れ~~ → 14 の 7章・4.5 で決定
- [x] ~~退会画面・利用規約の再同意画面の置き場所~~ → 04 画面一覧で決定（退会は S-11 アカウント設定 → S-12 退会、再同意は S-13）
- [x] ~~Neon のバックアップにデータが残る期間~~ → 16 の 9章で決定（Free プランの復元の履歴は最大 6 時間。プライバシーポリシーに書く）
- [ ] メールアドレスの変更（F-29、2026-12-12 追加・Could）用に、email_tokens の種類 `email_change` と変更先アドレスの列を足す → F-29 を作るスプリントの前に設計する
- [x] ~~退会機能が要件定義書に無い~~ → 2026-12-11 に F-27 として要件定義書に追加し、4.8 で設計した
