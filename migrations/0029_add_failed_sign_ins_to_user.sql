ALTER TABLE user ADD COLUMN failed_sign_in_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user ADD COLUMN last_failed_sign_in_at INTEGER;
