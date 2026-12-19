CREATE TABLE loved_item (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  url TEXT,
  note TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT ck_loved_item_tags_is_array CHECK (tags GLOB '[[]*]')
);

CREATE INDEX idx_loved_item_user ON loved_item(user_id);

CREATE TABLE loved_item_share (
  id TEXT PRIMARY KEY NOT NULL,
  item_id TEXT NOT NULL REFERENCES loved_item(id) ON DELETE CASCADE,
  shared_with_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  CONSTRAINT uq_loved_item_shared_with UNIQUE (item_id, shared_with_id)
);

CREATE INDEX idx_loved_item_share_user ON loved_item_share(shared_with_id);
