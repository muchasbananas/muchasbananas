/**
 * The duty data in D1 (docs/duty-matrix-design.md §2.4, issue #73): read by the API, written by the
 * ingest Worker (apps/ingest-worker) and, for hand-verified rows, by `bundledStatements`.
 *
 * Which source the API serves a jurisdiction's rates from is `RATE_SOURCE`. Every jurisdiction is
 * served from the bundled rules/tariffs data until the ingested rows can replace it (see the note
 * there); the read path is the same for both and is proven by the quote regression's D1 mode
 * (scripts/quote-regression.ts --d1). What the API already reads from ingested rows is the
 * trade-defence measures (anti-dumping and countervailing duties), which make a line blocking.
 */
import type { TariffJurisdiction } from "../schemas.js";
import type { DutyExpr, DutySet, GoodsCode, Measure } from "./model.js";

/** A D1 database or session (the Sessions API: `db.withSession()`). */
export type DutyDb = Pick<D1Database, "prepare">;

/**
 * The source each jurisdiction's rates are served from. "bundled" is rules/tariffs (compiled in
 * the API, and stored in D1 as source "bundled"). Switching a jurisdiction to an ingest source
 * ("eu.taric", "us.hts") is a decision of the owner: the ingested schedule holds every national
 * code, so quotes without one would need it (design §6, Q1), and the US special-program and
 * column 2 groups are not yet resolved to countries.
 */
export const RATE_SOURCE: Record<TariffJurisdiction, string> = {
  EU: "bundled",
  GB: "bundled",
  US: "bundled",
  JP: "bundled",
  CA: "bundled",
  SG: "bundled",
  CH: "bundled",
};

/** The ingest source of each jurisdiction's trade-defence measures, and its expected interval. */
export const TRADE_DEFENCE_SOURCE: Partial<
  Record<
    TariffJurisdiction,
    { sourceId: string; name: string; runSource: string; maxAgeHours: number; url: string }
  >
> = {
  // Weekday runs at 19:30 UTC: a Friday run is followed by Monday's, 72 hours later.
  EU: {
    sourceId: "eu.taric",
    name: "EU TARIC",
    runSource: "eu.taric.daily",
    maxAgeHours: 4 * 24,
    url: "https://circabc.europa.eu/ui/group/0e5f18c2-4b2f-42e9-aed4-dfe50ae1263b/library/64db9d0f-e7c9-4084-afe9-f47e70e53c10",
  },
};

interface MeasureRow {
  id: string;
  jurisdiction: TariffJurisdiction;
  goods_code: string;
  applies_to_descendants: number;
  kind: Measure["kind"];
  geo_include: string;
  geo_exclude: string;
  preference: string | null;
  duty: string;
  valid_from: string;
  valid_to: string | null;
  source_url: string;
  claim_paths: string;
}

interface GoodsRow {
  jurisdiction: TariffJurisdiction;
  code: string;
  hs6: string;
  parent: string | null;
  declarable: number;
  description: string;
  valid_from: string;
  valid_to: string | null;
}

/**
 * Rows of an ingest source count only when every quote of the row was verified against the
 * archived artifact (provenance.verified_at). Bundled rows carry claim paths instead.
 */
const VERIFIED = `(m.source_id = 'bundled' OR (
  EXISTS (SELECT 1 FROM provenance p WHERE p.measure_id = m.id)
  AND NOT EXISTS (SELECT 1 FROM provenance p WHERE p.measure_id = m.id AND p.verified_at IS NULL)))`;

const toMeasure = (r: MeasureRow): Measure => ({
  id: r.id,
  jurisdiction: r.jurisdiction,
  goodsCode: r.goods_code,
  appliesToDescendants: r.applies_to_descendants === 1,
  kind: r.kind,
  geo: { include: JSON.parse(r.geo_include), exclude: JSON.parse(r.geo_exclude) },
  preference: r.preference === null ? null : JSON.parse(r.preference),
  duty: JSON.parse(r.duty) as DutyExpr,
  validFrom: r.valid_from,
  validTo: r.valid_to,
  provenance: [],
  claimPaths: JSON.parse(r.claim_paths),
  sourceUrl: r.source_url,
});

/** One source's duty data of a jurisdiction, in data order. */
export async function dutySetFromD1(
  db: DutyDb,
  jurisdiction: TariffJurisdiction,
  sourceId: string,
  currency: string,
): Promise<DutySet> {
  const [goods, measures] = await Promise.all([
    db
      .prepare(
        `SELECT jurisdiction, code, hs6, parent, declarable, description, valid_from, valid_to
         FROM goods_codes WHERE jurisdiction = ? AND source_id = ?
         AND (source_id = 'bundled' OR verified_at IS NOT NULL) ORDER BY ord`,
      )
      .bind(jurisdiction, sourceId)
      .all<GoodsRow>(),
    db
      .prepare(
        `SELECT id, jurisdiction, goods_code, applies_to_descendants, kind, geo_include, geo_exclude,
         preference, duty, valid_from, valid_to, source_url, claim_paths
         FROM measures m WHERE jurisdiction = ? AND source_id = ? AND ${VERIFIED} ORDER BY ord`,
      )
      .bind(jurisdiction, sourceId)
      .all<MeasureRow>(),
  ]);
  return {
    jurisdiction,
    currency,
    goodsCodes: goods.results.map(
      (g): GoodsCode => ({
        jurisdiction: g.jurisdiction,
        code: g.code,
        hs6: g.hs6,
        parent: g.parent,
        declarable: g.declarable === 1,
        description: g.description,
        validFrom: g.valid_from,
        validTo: g.valid_to,
      }),
    ),
    measures: measures.results.map(toMeasure),
  };
}

/** Statements that replace the "bundled" rows of a jurisdiction with a compiled tariff file. */
export function bundledStatements(db: D1Database, set: DutySet): D1PreparedStatement[] {
  const jur = set.jurisdiction;
  const out = [
    db.prepare("DELETE FROM measures WHERE jurisdiction = ? AND source_id = 'bundled'").bind(jur),
    db
      .prepare("DELETE FROM goods_codes WHERE jurisdiction = ? AND source_id = 'bundled'")
      .bind(jur),
  ];
  set.goodsCodes.forEach((g, ord) => {
    out.push(
      db
        .prepare(
          `INSERT INTO goods_codes (jurisdiction, source_id, code, valid_from, valid_to, hs6, parent,
           declarable, description, ord) VALUES (?, 'bundled', ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          jur,
          g.code,
          g.validFrom,
          g.validTo,
          g.hs6,
          g.parent,
          g.declarable ? 1 : 0,
          g.description,
          ord,
        ),
    );
  });
  set.measures.forEach((m, ord) => {
    out.push(
      db
        .prepare(
          `INSERT INTO measures (id, jurisdiction, source_id, native_key, hs6, goods_code,
           applies_to_descendants, kind, geo_include, geo_exclude, preference, duty, valid_from,
           valid_to, source_url, claim_paths, ord)
           VALUES (?, ?, 'bundled', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          m.id,
          jur,
          m.id,
          m.goodsCode.replace(/\D/g, "").slice(0, 6).padEnd(6, "0"),
          m.goodsCode,
          m.appliesToDescendants ? 1 : 0,
          m.kind,
          JSON.stringify(m.geo.include),
          JSON.stringify(m.geo.exclude),
          m.preference === null ? null : JSON.stringify(m.preference),
          JSON.stringify(m.duty),
          m.validFrom,
          m.validTo,
          m.sourceUrl,
          JSON.stringify(m.claimPaths),
          ord,
        ),
    );
  });
  return out;
}

// ---------- trade defence ----------

/** An anti-dumping or countervailing measure from an ingest source, its groups resolved. */
export interface TradeDefenceMeasure {
  id: string;
  kind: "anti_dumping" | "countervailing";
  /** The goods code as the source writes it (TARIC: 10 digits). */
  goodsCode: string;
  /** ISO2 origins (groups resolved to their members), or "*". */
  origins: string[];
  excluded: string[];
  validFrom: string;
  validTo: string | null;
  legalAct: string | null;
  dutyText: string | null;
  sourceUrl: string;
}

/** What the API knows of a jurisdiction's trade-defence data. */
export interface TradeDefenceData {
  sourceId: string;
  measures: TradeDefenceMeasure[];
  /** When the source last ingested successfully (ingest_runs), null if never. */
  lastSuccess: string | null;
  maxAgeHours: number;
  /** Set when read: whether `lastSuccess` was older than `maxAgeHours` then (`isStale`). */
  stale?: boolean;
}

/** Trade-defence measures in force on or after `from`, and the source's last successful ingest. */
export async function tradeDefenceFromD1(
  db: DutyDb,
  jurisdiction: TariffJurisdiction,
  from: string,
): Promise<TradeDefenceData | null> {
  const source = TRADE_DEFENCE_SOURCE[jurisdiction];
  if (!source) return null;
  const [measures, groups, last] = await Promise.all([
    db
      .prepare(
        `SELECT id, kind, goods_code, geo_include, geo_exclude, valid_from, valid_to, legal_act,
         duty_text, source_url FROM measures m
         WHERE jurisdiction = ? AND source_id = ? AND kind IN ('anti_dumping', 'countervailing')
         AND (valid_to IS NULL OR valid_to > ?) AND ${VERIFIED} ORDER BY ord`,
      )
      .bind(jurisdiction, source.sourceId, from)
      .all<{
        id: string;
        kind: TradeDefenceMeasure["kind"];
        goods_code: string;
        geo_include: string;
        geo_exclude: string;
        valid_from: string;
        valid_to: string | null;
        legal_act: string | null;
        duty_text: string | null;
        source_url: string;
      }>(),
    db
      .prepare(
        `SELECT group_id, member FROM geo_groups WHERE jurisdiction = ? AND source_id = ?
         AND verified_at IS NOT NULL AND (valid_to IS NULL OR valid_to > ?)`,
      )
      .bind(jurisdiction, source.sourceId, from)
      .all<{ group_id: string; member: string }>(),
    db
      .prepare(
        "SELECT max(finished_at) AS at FROM ingest_runs WHERE source_id = ? AND status IN ('ok', 'unchanged')",
      )
      .bind(source.runSource)
      .first<{ at: string | null }>(),
  ]);
  const members = new Map<string, string[]>();
  for (const g of groups.results) {
    members.set(g.group_id, [...(members.get(g.group_id) ?? []), g.member]);
  }
  /** A group's members; an unresolvable group stays as its id, so it covers no ISO2 origin. */
  const resolve = (keys: string[]) =>
    keys.flatMap((k) => (k === "*" ? ["*"] : (members.get(k) ?? [k])));
  return {
    sourceId: source.sourceId,
    lastSuccess: last?.at ?? null,
    maxAgeHours: source.maxAgeHours,
    measures: measures.results.map((r) => ({
      id: r.id,
      kind: r.kind,
      goodsCode: r.goods_code,
      origins: resolve(JSON.parse(r.geo_include)),
      excluded: resolve(JSON.parse(r.geo_exclude)),
      validFrom: r.valid_from,
      validTo: r.valid_to,
      legalAct: r.legal_act,
      dutyText: r.duty_text,
      sourceUrl: r.source_url,
    })),
  };
}

/** "8517130000" -> "851713": the code without its trailing zero pairs (its level in the tree). */
const significant = (code: string) => {
  const digits = code.replace(/\D/g, "");
  let s = digits;
  while (s.length > 2 && s.endsWith("00")) s = s.slice(0, -2);
  return s;
};

/**
 * The trade-defence measures that apply, or may apply, to a line on `date`: attached to its code
 * or above it, or, without a national code, anywhere under its HS6.
 */
export function tradeDefenceFor(
  data: TradeDefenceData | undefined,
  hs6: string,
  code: string | null,
  origin: string | null,
  date: string,
): TradeDefenceMeasure[] {
  if (!data || !origin) return [];
  const line = code ? code.replace(/\D/g, "") : hs6;
  return data.measures.filter((m) => {
    if (m.validFrom > date || (m.validTo !== null && date >= m.validTo)) return false;
    if (m.excluded.includes(origin)) return false;
    if (!m.origins.includes("*") && !m.origins.includes(origin)) return false;
    const at = significant(m.goodsCode);
    return line.startsWith(at) || (code === null && at.startsWith(hs6));
  });
}

/** Whether the source's last successful ingest is older than its interval allows (or never ran). */
export function isStale(data: TradeDefenceData, now: Date): boolean {
  if (data.lastSuccess === null) return true;
  return now.getTime() - Date.parse(data.lastSuccess) > data.maxAgeHours * 3_600_000;
}

// ---------- ingest health ----------

/**
 * The runs the ingest Worker records (ingest_runs.source_id) and how old their last success may
 * be. /health reports them; the "Ingest alert" workflow opens an issue when one fails or is stale.
 */
export const INGEST_RUNS: Record<string, { maxAgeHours: number }> = {
  "eu.taric.monthly": { maxAgeHours: 4 * 24 },
  "eu.taric.daily": { maxAgeHours: 4 * 24 },
  "us.hts.exportList": { maxAgeHours: 2 * 24 },
  "us.hts.load": { maxAgeHours: 2 * 24 },
};

export interface IngestHealth {
  source: string;
  lastRun: string | null;
  lastStatus: string | null;
  lastError: string | null;
  lastSuccess: string | null;
  stale: boolean;
}

export async function ingestHealth(db: DutyDb, now: Date): Promise<IngestHealth[]> {
  const rows = await db
    .prepare(
      `SELECT source_id,
         max(CASE WHEN status IN ('ok', 'unchanged') THEN finished_at END) AS last_success,
         (SELECT r.started_at FROM ingest_runs r WHERE r.source_id = i.source_id ORDER BY r.started_at DESC LIMIT 1) AS last_run,
         (SELECT r.status FROM ingest_runs r WHERE r.source_id = i.source_id ORDER BY r.started_at DESC LIMIT 1) AS last_status,
         (SELECT r.error FROM ingest_runs r WHERE r.source_id = i.source_id ORDER BY r.started_at DESC LIMIT 1) AS last_error
       FROM ingest_runs i GROUP BY source_id`,
    )
    .all<{
      source_id: string;
      last_success: string | null;
      last_run: string | null;
      last_status: string | null;
      last_error: string | null;
    }>();
  const bySource = new Map(rows.results.map((r) => [r.source_id, r]));
  return Object.entries(INGEST_RUNS).map(([source, { maxAgeHours }]) => {
    const r = bySource.get(source);
    const lastSuccess = r?.last_success ?? null;
    return {
      source,
      lastRun: r?.last_run ?? null,
      lastStatus: r?.last_status ?? null,
      lastError: r?.last_error ?? null,
      lastSuccess,
      stale: isStale({ sourceId: source, measures: [], lastSuccess, maxAgeHours }, now),
    };
  });
}
