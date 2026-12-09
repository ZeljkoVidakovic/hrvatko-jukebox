-- Guest accounts: unique username and a scrypt PIN. Existing rows keep their token.

ALTER TABLE users ADD COLUMN username TEXT;
ALTER TABLE users ADD COLUMN pin_hash TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS users_username ON users(username) WHERE username IS NOT NULL;
