ALTER TABLE doc_document ADD COLUMN expires_on TEXT;
ALTER TABLE doc_document ADD COLUMN is_expiry_pending INTEGER NOT NULL DEFAULT 0;
ALTER TABLE todo_digest_settings ADD COLUMN last_docs_date TEXT;

UPDATE doc_document SET is_expiry_pending = 1 WHERE fields <> '[]';
