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
