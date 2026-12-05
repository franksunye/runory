-- Private working copy of a report prepared from a submitted visit-form revision.
-- Customer-facing service_report records are created only when an owner publishes.
CREATE TABLE IF NOT EXISTS {{RUNORY_RUNTIME_TABLE_PREFIX}}field_report_drafts (
  workspace_id TEXT NOT NULL,
  work_order_id TEXT NOT NULL,
  visit_id TEXT NOT NULL,
  submission_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  summary TEXT NOT NULL,
  resolution TEXT NOT NULL DEFAULT '',
  prepared_by_type TEXT NOT NULL CHECK (prepared_by_type IN ('api_key','user')),
  prepared_by_id TEXT NOT NULL,
  prepared_by_name TEXT,
  prepared_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  report_id TEXT,
  PRIMARY KEY (workspace_id, submission_id),
  UNIQUE (workspace_id, report_id),
  CHECK ((published_at IS NULL) = (report_id IS NULL))
);
