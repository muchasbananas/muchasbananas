-- Duty matrix canonical store (docs/duty-matrix-design.md §2.4). Row-level, source-level
-- (measures attached to the goods-tree node the source attaches them to, not expanded per code).
-- Dates: valid_from is the first day in force, valid_to the first day no longer in force
-- (exclusive), NULL = open. No "known at" columns (issue #24, decided 2026-12-05).

-- Every fetched source response; the bytes are in R2 at raw/<sha256>.
CREATE TABLE raw_artifacts (
  sha256 TEXT PRIMARY KEY CHECK (length(sha256) = 64),
  source_id TEXT NOT NULL,
  request_url TEXT NOT NULL,
  retrieved_at TEXT NOT NULL,
  http_status INTEGER NOT NULL,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  source_version TEXT
);
CREATE INDEX raw_artifacts_by_source ON raw_artifacts (source_id, retrieved_at);

CREATE TABLE goods_codes (
  jurisdiction TEXT NOT NULL,
  code TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  hs6 TEXT NOT NULL CHECK (length(hs6) = 6),
  parent TEXT,
  declarable INTEGER NOT NULL CHECK (declarable IN (0, 1)),
  description TEXT NOT NULL,
  PRIMARY KEY (jurisdiction, code, valid_from),
  CHECK (valid_to IS NULL OR valid_from < valid_to)
);
CREATE INDEX goods_codes_by_hs6 ON goods_codes (jurisdiction, hs6, valid_from);

CREATE TABLE measures (
  id TEXT PRIMARY KEY,
  jurisdiction TEXT NOT NULL,
  goods_code TEXT NOT NULL,
  applies_to_descendants INTEGER NOT NULL CHECK (applies_to_descendants IN (0, 1)),
  kind TEXT NOT NULL,
  geo_include TEXT NOT NULL, -- JSON array
  geo_exclude TEXT NOT NULL DEFAULT '[]', -- JSON array
  preference TEXT, -- JSON (PreferenceSchema), NULL unless kind = 'preferential'
  duty TEXT NOT NULL, -- JSON (DutyExpr)
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  source_url TEXT NOT NULL,
  CHECK (valid_to IS NULL OR valid_from < valid_to)
);
CREATE INDEX measures_by_code ON measures (jurisdiction, goods_code, valid_from);
CREATE INDEX measures_by_kind ON measures (jurisdiction, kind);

-- Evidence per measure field: a locator into an archived artifact and the verbatim text there.
CREATE TABLE provenance (
  measure_id TEXT NOT NULL REFERENCES measures (id),
  field TEXT, -- NULL = the whole row
  artifact TEXT NOT NULL REFERENCES raw_artifacts (sha256),
  locator TEXT NOT NULL, -- JSON (LocatorSchema)
  extracted_text TEXT NOT NULL,
  legal_basis TEXT, -- JSON (LegalActRefSchema)
  in_force_version TEXT NOT NULL,
  in_force_from TEXT NOT NULL,
  parser TEXT NOT NULL,
  verified_at TEXT -- set by the locator verifier; a measure is served only when every row is set
);
CREATE INDEX provenance_by_measure ON provenance (measure_id);
CREATE INDEX provenance_by_artifact ON provenance (artifact);

-- One row per scheduled run, for freshness (stale marking) and failure alerts.
CREATE TABLE ingest_runs (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  cron TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('running', 'ok', 'unchanged', 'error')),
  artifact TEXT REFERENCES raw_artifacts (sha256),
  error TEXT
);
CREATE INDEX ingest_runs_by_source ON ingest_runs (source_id, started_at);

-- Description search over goods codes (website search, R11 in the workload analysis).
CREATE VIRTUAL TABLE goods_code_search USING fts5 (jurisdiction, code, description);
