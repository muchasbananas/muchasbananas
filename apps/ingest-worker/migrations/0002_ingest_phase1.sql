-- Phase 1 (issue #73): ingested rows carry their source and native identity; goods codes and
-- group memberships carry provenance; ingest state per source. The tables below were empty when
-- this migration was written (phase 0 wrote raw_artifacts and ingest_runs only).

DROP TABLE goods_codes;
CREATE TABLE goods_codes (
  jurisdiction TEXT NOT NULL,
  source_id TEXT NOT NULL, -- "bundled" (rules/tariffs) or an ingest source id ("eu.taric")
  code TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  hs6 TEXT NOT NULL CHECK (length(hs6) = 6),
  parent TEXT,
  declarable INTEGER NOT NULL CHECK (declarable IN (0, 1)),
  description TEXT NOT NULL,
  ord INTEGER NOT NULL DEFAULT 0, -- data order, which the engine keeps
  artifact TEXT REFERENCES raw_artifacts (sha256),
  locator TEXT, -- JSON (LocatorSchema)
  extracted_text TEXT,
  verified_at TEXT,
  PRIMARY KEY (jurisdiction, source_id, code, valid_from),
  CHECK (valid_to IS NULL OR valid_from < valid_to)
);
CREATE INDEX goods_codes_by_hs6 ON goods_codes (jurisdiction, hs6, valid_from);

DROP INDEX provenance_by_measure;
DROP INDEX provenance_by_artifact;
DROP TABLE provenance;
DROP INDEX measures_by_code;
DROP INDEX measures_by_kind;
DROP TABLE measures;

CREATE TABLE measures (
  id TEXT PRIMARY KEY,
  jurisdiction TEXT NOT NULL,
  source_id TEXT NOT NULL,
  native_key TEXT, -- identity in the source (TARIC: goods|addcode|order|origin|type|start)
  native_type TEXT, -- TARIC measure type, e.g. "103"
  hs6 TEXT NOT NULL, -- first six digits of goods_code (a chapter or heading: padded with zeros)
  goods_code TEXT NOT NULL,
  applies_to_descendants INTEGER NOT NULL CHECK (applies_to_descendants IN (0, 1)),
  kind TEXT NOT NULL,
  geo_include TEXT NOT NULL, -- JSON array
  geo_exclude TEXT NOT NULL DEFAULT '[]', -- JSON array
  preference TEXT, -- JSON (PreferenceSchema), NULL unless kind = 'preferential'
  additional_code TEXT,
  order_number TEXT,
  legal_act TEXT, -- as the source names it, e.g. "Regulation 2261/98"
  duty TEXT NOT NULL, -- JSON (DutyExpr)
  duty_text TEXT, -- the duty as the source writes it
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  source_url TEXT NOT NULL,
  claim_paths TEXT NOT NULL DEFAULT '{}', -- JSON; bundled rows: the tariff claims they carry
  ord INTEGER NOT NULL DEFAULT 0,
  CHECK (valid_to IS NULL OR valid_from < valid_to)
);
CREATE INDEX measures_by_code ON measures (jurisdiction, goods_code, valid_from);
CREATE INDEX measures_by_hs6 ON measures (jurisdiction, source_id, hs6);
CREATE INDEX measures_by_kind ON measures (jurisdiction, kind);
CREATE UNIQUE INDEX measures_by_native_key ON measures (jurisdiction, source_id, native_key);

CREATE TABLE provenance (
  measure_id TEXT NOT NULL REFERENCES measures (id) ON DELETE CASCADE,
  field TEXT,
  artifact TEXT NOT NULL REFERENCES raw_artifacts (sha256),
  locator TEXT NOT NULL,
  extracted_text TEXT NOT NULL,
  legal_basis TEXT,
  in_force_version TEXT NOT NULL,
  in_force_from TEXT NOT NULL,
  parser TEXT NOT NULL,
  verified_at TEXT
);
CREATE INDEX provenance_by_measure ON provenance (measure_id);
CREATE INDEX provenance_by_artifact ON provenance (artifact);

-- Geographical group memberships (TARIC "Geographical areas composition"), in force by date.
CREATE TABLE geo_groups (
  jurisdiction TEXT NOT NULL,
  group_id TEXT NOT NULL, -- "TARIC:2020"
  member TEXT NOT NULL, -- ISO2 or another group
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  source_id TEXT NOT NULL,
  artifact TEXT NOT NULL REFERENCES raw_artifacts (sha256),
  locator TEXT NOT NULL,
  extracted_text TEXT NOT NULL,
  verified_at TEXT,
  PRIMARY KEY (jurisdiction, group_id, member, valid_from)
);
CREATE INDEX geo_groups_by_member ON geo_groups (jurisdiction, member);

-- What each source has loaded: e.g. the monthly extract and the last daily delta applied.
CREATE TABLE ingest_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL, -- JSON
  updated_at TEXT NOT NULL
);

ALTER TABLE ingest_runs ADD COLUMN detail TEXT; -- JSON: counts, the publication applied
