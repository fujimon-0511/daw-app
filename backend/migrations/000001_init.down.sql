-- 000001_init.down.sql（作ったものを逆の順番で消す）
DROP TABLE rate_limits;
DROP TABLE email_tokens;
DROP TABLE refresh_tokens;
DROP TABLE song_versions;
DROP TABLE songs;
DROP TABLE users;
DROP FUNCTION set_updated_at();
