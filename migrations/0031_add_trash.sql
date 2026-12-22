ALTER TABLE todo ADD COLUMN deleted_at INTEGER;
ALTER TABLE todo ADD COLUMN deleted_by_id TEXT REFERENCES user(id) ON DELETE SET NULL;
CREATE INDEX idx_todo_deleted ON todo(deleted_at) WHERE deleted_at IS NOT NULL;

ALTER TABLE loved_item ADD COLUMN deleted_at INTEGER;
ALTER TABLE loved_item ADD COLUMN deleted_by_id TEXT REFERENCES user(id) ON DELETE SET NULL;
CREATE INDEX idx_loved_item_deleted ON loved_item(deleted_at) WHERE deleted_at IS NOT NULL;

ALTER TABLE doc_folder ADD COLUMN deleted_at INTEGER;
ALTER TABLE doc_folder ADD COLUMN deleted_by_id TEXT REFERENCES user(id) ON DELETE SET NULL;
CREATE INDEX idx_doc_folder_deleted ON doc_folder(deleted_at) WHERE deleted_at IS NOT NULL;

ALTER TABLE doc_document ADD COLUMN deleted_at INTEGER;
ALTER TABLE doc_document ADD COLUMN deleted_by_id TEXT REFERENCES user(id) ON DELETE SET NULL;
CREATE INDEX idx_doc_document_deleted ON doc_document(deleted_at) WHERE deleted_at IS NOT NULL;

ALTER TABLE doc_image ADD COLUMN deleted_at INTEGER;
ALTER TABLE doc_image ADD COLUMN deleted_by_id TEXT REFERENCES user(id) ON DELETE SET NULL;
CREATE INDEX idx_doc_image_deleted ON doc_image(deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE deleted_month (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  month INTEGER NOT NULL,
  plan_id TEXT,
  planned_balance_change INTEGER,
  plan_comment TEXT,
  plan_currency TEXT NOT NULL,
  deleted_at INTEGER NOT NULL,
  deleted_by_id TEXT REFERENCES user(id) ON DELETE SET NULL,
  CONSTRAINT ck_deleted_month_range CHECK (month BETWEEN 0 AND 11)
);
CREATE INDEX idx_deleted_month_user ON deleted_month(user_id);
CREATE INDEX idx_deleted_month_deleted ON deleted_month(deleted_at);

CREATE TABLE deleted_entry (
  id TEXT PRIMARY KEY NOT NULL,
  month_id TEXT NOT NULL REFERENCES deleted_month(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('balance', 'income', 'expense')),
  description TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  date TEXT,
  is_optional INTEGER
);
CREATE INDEX idx_deleted_entry_month ON deleted_entry(month_id);
