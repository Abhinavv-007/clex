ALTER TABLE transfer_sessions ADD COLUMN ledger_data TEXT;
ALTER TABLE transfer_sessions ADD COLUMN proof_index INTEGER;
ALTER TABLE transfer_sessions ADD COLUMN proof_receipt TEXT;
ALTER TABLE transfer_sessions ADD COLUMN anchored_at INTEGER;
ALTER TABLE transfer_sessions ADD COLUMN anchor_attempts INTEGER NOT NULL DEFAULT 0;

CREATE INDEX idx_sessions_unanchored
  ON transfer_sessions(started_at, id)
  WHERE ledger_data IS NOT NULL AND proof_index IS NULL AND anchor_attempts < 10;
