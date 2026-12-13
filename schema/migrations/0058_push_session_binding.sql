-- Transaction: required
-- Bind each newly enrolled workspace device to its authenticated session.
-- The opaque internal session id is never included in public subscription views.
ALTER TABLE {{RUNORY_RUNTIME_TABLE_PREFIX}}push_subscriptions ADD COLUMN session_id TEXT;
CREATE INDEX IF NOT EXISTS idx_push_session ON {{RUNORY_RUNTIME_TABLE_PREFIX}}push_subscriptions(session_id, status);
