CREATE TABLE loved_share (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  shared_with_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  CONSTRAINT uq_loved_share_owner_shared_with UNIQUE (owner_id, shared_with_id)
);

CREATE INDEX idx_loved_share_shared_with ON loved_share(shared_with_id);
