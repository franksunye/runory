-- Transaction: required
-- Durable ownership/provenance for maintained Pack Forms. Deliberately not
-- foreign-keyed to pack_installations: uninstall retains Forms and their history.
CREATE TABLE IF NOT EXISTS {{RUNORY_RUNTIME_TABLE_PREFIX}}pack_form_contributions (
  workspace_id TEXT NOT NULL,
  pack_id TEXT NOT NULL,
  contribution_key TEXT NOT NULL,
  pack_version TEXT NOT NULL,
  manifest_checksum TEXT NOT NULL,
  contribution_checksum TEXT NOT NULL,
  form_key TEXT NOT NULL,
  form_definition_id TEXT NOT NULL,
  form_definition_version_id TEXT NOT NULL,
  definition_checksum TEXT NOT NULL,
  bindings_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, pack_id, contribution_key),
  UNIQUE (workspace_id, form_definition_id)
);
