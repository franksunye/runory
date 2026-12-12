-- Tolerant: true
-- Shared business table may be absent until first module installation.
ALTER TABLE {{BUSINESS_TABLE_PREFIX}}technician ADD COLUMN aggregate_version INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS {{RUNORY_RUNTIME_TABLE_PREFIX}}starter_applications (
  workspace_id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL,
  template_version TEXT NOT NULL,
  navigation_json TEXT NOT NULL,
  widgets_json TEXT NOT NULL,
  applied_by TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
