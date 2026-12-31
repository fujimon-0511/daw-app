-- 毎日の片付け：期限の過ぎた行を消し、消した数を返す（13 の 10章）。1 つの文なので、途中で失敗したら何も消えない
WITH
-- 更新用トークン：使用済み（used_at あり）でも期限内なら残す（再利用されたときに気づくため。14 の 3.3）
r AS (DELETE FROM refresh_tokens WHERE expires_at < now() RETURNING 1),
-- メールのトークン
e AS (DELETE FROM email_tokens WHERE expires_at < now() RETURNING 1),
-- レート制限：1 日より古い枠（書き込みのついでの片付けの取りこぼし分。03 の 4.6）
l AS (DELETE FROM rate_limits WHERE window_start < now() - interval '1 day' RETURNING 1)
SELECT
  (SELECT count(*) FROM r) AS refresh_tokens,
  (SELECT count(*) FROM e) AS email_tokens,
  (SELECT count(*) FROM l) AS rate_limits;
