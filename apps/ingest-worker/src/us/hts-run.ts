/**
 * The US HTS ingest (docs/duty-matrix-design.md §4 phase 2a, started in phase 1): after the daily
 * fetch archives the export (ingest.ts `runSource`), load the latest archived export into D1 when
 * it is not the one loaded, and verify every row against the archive.
 */
import { sha256Hex } from "../../../api/src/customs/duty/archive.js";
import type { StepRunner } from "../eu/taric-run.js";
import {
  getState,
  replaceMonthly,
  type SourceScope,
  setState,
  verifyArtifactRows,
} from "../eu/taric-store.js";
import { d1Storage, type IngestEnv, runSource } from "../ingest.js";
import type { IngestSource } from "../sources.js";
import { type HtsRow, parseHts } from "./hts.js";

export const HTS_SCOPE: SourceScope = { jurisdiction: "US", sourceId: "us.hts" };
const LOAD_SOURCE = "us.hts.load";

export async function runHts(
  env: IngestEnv,
  source: IngestSource,
  step: StepRunner,
  cron: string,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(),
) {
  const fetched = await step.do("fetch and archive", async () => {
    const r = await runSource(source, cron, d1Storage(env, source), fetcher, now);
    return { status: r.status, error: r.error ?? null };
  });
  if (fetched.status === "error") return fetched;
  return step.do("load into D1", async () => {
    const db = env.DUTY_DB;
    const startedAt = now().toISOString();
    const latest = await db
      .prepare(
        "SELECT sha256, retrieved_at FROM raw_artifacts WHERE source_id = ? ORDER BY retrieved_at DESC LIMIT 1",
      )
      .bind(source.id)
      .first<{ sha256: string; retrieved_at: string }>();
    if (!latest) throw new Error(`No archived ${source.id} artifact`);
    const loaded = await getState<{ artifact: string }>(db, LOAD_SOURCE);
    const record = (status: "ok" | "unchanged" | "error", detail: unknown, error?: string) =>
      db
        .prepare(
          "INSERT INTO ingest_runs (id, source_id, cron, started_at, finished_at, status, artifact, error, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(
          crypto.randomUUID(),
          LOAD_SOURCE,
          cron,
          startedAt,
          now().toISOString(),
          status,
          latest.sha256,
          error ?? null,
          JSON.stringify(detail),
        )
        .run();
    if (loaded?.artifact === latest.sha256) {
      await record("unchanged", {});
      return { status: "unchanged" as const, error: null };
    }
    const archive = d1Storage(env, source).archive;
    const bytes = await archive.get(latest.sha256);
    if (!bytes || (await sha256Hex(bytes)) !== latest.sha256) {
      throw new Error(`artifact ${latest.sha256} is missing or corrupt`);
    }
    const rows = JSON.parse(new TextDecoder().decode(bytes)) as HtsRow[];
    const { goods, measures } = parseHts(rows, {
      artifact: latest.sha256,
      retrievedOn: latest.retrieved_at.slice(0, 10),
    });
    await replaceMonthly(db, { measures, goods, geo: [], sourceUrl: source.url }, HTS_SCOPE);
    const v = await verifyArtifactRows(db, archive, latest.sha256, now().toISOString());
    await setState(db, LOAD_SOURCE, { artifact: latest.sha256 }, now().toISOString());
    const ok = v.failed.length === 0;
    await record(
      ok ? "ok" : "error",
      {
        measures: measures.length,
        goodsCodes: goods.length,
        verified: v.verified,
        failed: v.failed.slice(0, 20),
      },
      ok ? undefined : `${v.failed.length} rows failed verification`,
    );
    return { status: ok ? ("ok" as const) : ("error" as const), error: null };
  });
}
