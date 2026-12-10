/**
 * Writes TARIC rows to D1 and verifies their provenance against the raw archive
 * (docs/duty-matrix-design.md §3.1 item 2, §7.3). A row is served only when its provenance is
 * verified (`verified_at` set).
 */
import {
  type ArchiveStore,
  extractMany,
  sha256Hex,
} from "../../../api/src/customs/duty/archive.js";
import type { Locator } from "../../../api/src/customs/duty/model.js";
import type { TaricGeoMember, TaricGoodsCode, TaricMeasure } from "./taric.js";

export const TARIC_SOURCE = "eu.taric";

/** Which rows a load replaces: one source's rows in one jurisdiction. */
export interface SourceScope {
  jurisdiction: "EU" | "GB" | "US" | "CA" | "JP" | "CH" | "SG";
  sourceId: string;
}
export const TARIC_SCOPE: SourceScope = { jurisdiction: "EU", sourceId: TARIC_SOURCE };
/** Statements per D1 batch call. */
const CHUNK = 200;

async function batched(db: D1Database, statements: D1PreparedStatement[]) {
  for (let i = 0; i < statements.length; i += CHUNK) {
    await db.batch(statements.slice(i, i + CHUNK));
  }
}

const hs6Of = (code: string) => code.slice(0, 6).padEnd(6, "0");

function measureStatements(
  db: D1Database,
  m: TaricMeasure,
  sourceUrl: string,
  ord: number,
  scope: SourceScope,
) {
  return [
    db
      .prepare(
        `INSERT INTO measures (id, jurisdiction, source_id, native_key, native_type, hs6, goods_code,
          applies_to_descendants, kind, geo_include, geo_exclude, preference, additional_code,
          order_number, legal_act, duty, duty_text, valid_from, valid_to, source_url, ord)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        m.id,
        scope.jurisdiction,
        scope.sourceId,
        m.nativeKey,
        m.nativeType,
        hs6Of(m.goodsCode),
        m.goodsCode,
        m.kind,
        JSON.stringify(m.geoInclude),
        JSON.stringify(m.geoExclude),
        m.preference ? JSON.stringify(m.preference) : null,
        m.additionalCode,
        m.orderNumber,
        m.legalAct,
        JSON.stringify(m.duty),
        m.dutyText,
        m.validFrom,
        m.validTo,
        sourceUrl,
        ord,
      ),
    db
      .prepare(
        `INSERT INTO provenance (measure_id, field, artifact, locator, extracted_text, legal_basis,
          in_force_version, in_force_from, parser) VALUES (?, NULL, ?, ?, ?, NULL, ?, ?, ?)`,
      )
      .bind(
        m.id,
        m.provenance.artifact,
        JSON.stringify(m.provenance.locator),
        m.provenance.extractedText,
        m.provenance.inForce.versionId,
        m.provenance.inForce.applicableFrom,
        m.provenance.parser,
      ),
  ];
}

const deleteMeasure = (db: D1Database, id: string) => [
  db.prepare("DELETE FROM provenance WHERE measure_id = ?").bind(id),
  db.prepare("DELETE FROM measures WHERE id = ?").bind(id),
];

/** Replaces every row of a source (measures, goods codes, group memberships) with a full load. */
export async function replaceMonthly(
  db: D1Database,
  load: {
    measures: TaricMeasure[];
    goods: TaricGoodsCode[];
    geo: TaricGeoMember[];
    sourceUrl: string;
  },
  scope: SourceScope = TARIC_SCOPE,
) {
  await db.batch([
    db
      .prepare(
        `DELETE FROM provenance WHERE measure_id IN (SELECT id FROM measures WHERE jurisdiction = ? AND source_id = ?)`,
      )
      .bind(scope.jurisdiction, scope.sourceId),
    db
      .prepare("DELETE FROM measures WHERE jurisdiction = ? AND source_id = ?")
      .bind(scope.jurisdiction, scope.sourceId),
    db
      .prepare("DELETE FROM goods_codes WHERE jurisdiction = ? AND source_id = ?")
      .bind(scope.jurisdiction, scope.sourceId),
    db
      .prepare("DELETE FROM geo_groups WHERE jurisdiction = ? AND source_id = ?")
      .bind(scope.jurisdiction, scope.sourceId),
  ]);
  const statements: D1PreparedStatement[] = [];
  load.measures.forEach((m, i) => {
    statements.push(...measureStatements(db, m, load.sourceUrl, i, scope));
  });
  load.goods
    .filter((g) => g.suffix === "80")
    .forEach((g, i) => {
      statements.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO goods_codes (jurisdiction, source_id, code, valid_from, valid_to, hs6, parent,
              declarable, description, ord, artifact, locator, extracted_text)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            scope.jurisdiction,
            scope.sourceId,
            g.code,
            g.validFrom,
            g.validTo,
            hs6Of(g.code),
            g.parent,
            g.declarable ? 1 : 0,
            g.description,
            i,
            g.provenance.artifact,
            JSON.stringify(g.provenance.locator),
            g.provenance.extractedText,
          ),
      );
    });
  for (const g of load.geo) {
    statements.push(
      db
        .prepare(
          `INSERT OR REPLACE INTO geo_groups (jurisdiction, group_id, member, valid_from, valid_to, source_id,
            artifact, locator, extracted_text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          scope.jurisdiction,
          g.groupId,
          g.member,
          g.validFrom,
          g.validTo,
          scope.sourceId,
          g.provenance.artifact,
          JSON.stringify(g.provenance.locator),
          g.provenance.extractedText,
        ),
    );
  }
  await batched(db, statements);
}

/**
 * Applies one daily delta: INSERT and UPDATE replace the measure with the same native key, DELETE
 * removes it. Group exclusions are not in the delta; a replaced measure keeps the exclusions the
 * monthly load gave it.
 */
export async function applyDelta(
  db: D1Database,
  ops: { op: "INSERT" | "UPDATE" | "DELETE"; measure: TaricMeasure }[],
  sourceUrl: string,
  scope: SourceScope = TARIC_SCOPE,
): Promise<{ inserted: number; updated: number; deleted: number }> {
  const counts = { inserted: 0, updated: 0, deleted: 0 };
  const statements: D1PreparedStatement[] = [];
  const maxOrd =
    (
      await db
        .prepare("SELECT MAX(ord) AS o FROM measures WHERE jurisdiction = ? AND source_id = ?")
        .bind(scope.jurisdiction, scope.sourceId)
        .first<{ o: number | null }>()
    )?.o ?? 0;
  let ord = maxOrd + 1;
  for (const { op, measure } of ops) {
    const existing = await db
      .prepare("SELECT geo_exclude FROM measures WHERE id = ?")
      .bind(measure.id)
      .first<{ geo_exclude: string }>();
    statements.push(...deleteMeasure(db, measure.id));
    if (op === "DELETE") {
      counts.deleted++;
      continue;
    }
    const keep = existing ? (JSON.parse(existing.geo_exclude) as string[]) : [];
    statements.push(
      ...measureStatements(db, { ...measure, geoExclude: keep }, sourceUrl, ord++, scope),
    );
    if (existing) counts.updated++;
    else counts.inserted++;
  }
  await batched(db, statements);
  return counts;
}

/**
 * Verifies the unverified provenance of TARIC rows read from `artifact`: re-reads the archived
 * bytes (re-hashed), re-extracts each locator and compares with the stored quote. Sets
 * `verified_at` on the rows that match; returns the ones that do not.
 */
export async function verifyArtifactRows(
  db: D1Database,
  archive: ArchiveStore,
  artifact: string,
  now: string,
): Promise<{ verified: number; failed: string[] }> {
  const bytes = await archive.get(artifact);
  if (!bytes) return { verified: 0, failed: [`artifact ${artifact} is not in the archive`] };
  if ((await sha256Hex(bytes)) !== artifact) {
    return { verified: 0, failed: [`artifact ${artifact} does not hash to its address`] };
  }
  const tables = [
    {
      select:
        "SELECT rowid AS rid, locator, extracted_text FROM provenance WHERE artifact = ? AND verified_at IS NULL",
      update: "UPDATE provenance SET verified_at = ? WHERE rowid = ?",
    },
    {
      select:
        "SELECT rowid AS rid, locator, extracted_text FROM goods_codes WHERE artifact = ? AND verified_at IS NULL",
      update: "UPDATE goods_codes SET verified_at = ? WHERE rowid = ?",
    },
    {
      select:
        "SELECT rowid AS rid, locator, extracted_text FROM geo_groups WHERE artifact = ? AND verified_at IS NULL",
      update: "UPDATE geo_groups SET verified_at = ? WHERE rowid = ?",
    },
  ];
  let verified = 0;
  const failed: string[] = [];
  for (const t of tables) {
    const { results } = await db
      .prepare(t.select)
      .bind(artifact)
      .all<{ rid: number; locator: string; extracted_text: string }>();
    if (results.length === 0) continue;
    const locators = results.map((r) => JSON.parse(r.locator) as Locator);
    const texts = extractMany(bytes, locators);
    const updates: D1PreparedStatement[] = [];
    results.forEach((r, i) => {
      if (texts[i] === r.extracted_text) {
        updates.push(db.prepare(t.update).bind(now, r.rid));
        verified++;
      } else {
        failed.push(
          `${r.locator}: archived text ${JSON.stringify(texts[i])} differs from the quote`,
        );
      }
    });
    await batched(db, updates);
  }
  return { verified, failed };
}

/** Applies group exclusions to the loaded measures (in memory, before they are written). */
export function withExclusions(
  measures: TaricMeasure[],
  exclusions: { nativeKey: string; excluded: string }[],
): TaricMeasure[] {
  const byKey = new Map<string, string[]>();
  for (const e of exclusions)
    byKey.set(e.nativeKey, [...(byKey.get(e.nativeKey) ?? []), e.excluded]);
  return measures.map((m) => {
    const ex = byKey.get(m.nativeKey);
    return ex ? { ...m, geoExclude: [...new Set(ex)].sort() } : m;
  });
}

export async function getState<T>(db: D1Database, key: string): Promise<T | null> {
  const row = await db
    .prepare("SELECT value FROM ingest_state WHERE key = ?")
    .bind(key)
    .first<{ value: string }>();
  return row ? (JSON.parse(row.value) as T) : null;
}

export async function setState(db: D1Database, key: string, value: unknown, now: string) {
  await db
    .prepare(
      "INSERT INTO ingest_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(key, JSON.stringify(value), now)
    .run();
}
