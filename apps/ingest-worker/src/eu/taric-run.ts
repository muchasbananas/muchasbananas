/**
 * One TARIC ingest run, as Workflow steps (docs/duty-matrix-design.md §7.5):
 *
 * 1. Find the latest monthly extract on CIRCABC. If it is not the one loaded, archive its four
 *    files, replace every TARIC row in D1 with it, and verify the new rows against the archive.
 * 2. List the daily deltas and apply, oldest first, each one published after the loaded extract
 *    was produced and not yet applied; verify the rows it wrote.
 *
 * Every fetched file is archived unmodified (R2, and the public bucket: EU data may be
 * republished, §7.4) before it is parsed; parsing reads the archived bytes. Each step records an
 * `ingest_runs` row for its source ("eu.taric.monthly", "eu.taric.daily").
 */
import { archiveResponse, sha256Hex } from "../../../api/src/customs/duty/archive.js";
import type { RawArtifact } from "../../../api/src/customs/duty/model.js";
import { d1Storage, type IngestEnv } from "../ingest.js";
import type { IngestSource } from "../sources.js";
import {
  dailyUrl,
  discoverMonthly,
  fetchWithCookies,
  listDailyPublications,
  MONTHLY_FILES,
  type MonthlyFile,
  type MonthlyFileRef,
  parseDaily,
  parseMonthly,
  USER_AGENT,
  workbookCreated,
} from "./taric-source.js";
import {
  applyDelta,
  getState,
  replaceMonthly,
  setState,
  verifyArtifactRows,
} from "./taric-store.js";

/** The part of a Workflow step this run uses. */
export interface StepRunner {
  do<T>(name: string, fn: () => Promise<T>): Promise<T>;
}

export const MONTHLY_SOURCE: IngestSource = {
  id: "eu.taric.monthly",
  jurisdiction: "EU",
  cron: "30 19 * * 1-5",
  url: "https://circabc.europa.eu/ui/group/0e5f18c2-4b2f-42e9-aed4-dfe50ae1263b/library/64db9d0f-e7c9-4084-afe9-f47e70e53c10",
  sourceVersion: () => null,
};
export const DAILY_SOURCE: IngestSource = {
  id: "eu.taric.daily",
  jurisdiction: "EU",
  cron: "30 19 * * 1-5",
  url: "https://ec.europa.eu/taxation_customs/dds2/taric/daily_publications.jsp?Lang=en",
  sourceVersion: () => null,
};

interface MonthlyState {
  month: string;
  files: Record<MonthlyFile, MonthlyFileRef & { sha256: string }>;
  /** When the extract was produced (UTC ISO); deltas published after it are applied on top. */
  created: string;
}
interface DailyState {
  /** The last publication applied ("2026-12-09 19:20"). */
  lastApplied: string | null;
}

/** At most this many deltas per run, so a long backlog spreads over runs. */
const MAX_DELTAS_PER_RUN = 25;

async function archiveFetched(
  env: IngestEnv,
  source: IngestSource,
  res: Response,
  requestUrl: string,
  sourceVersion: string,
  retrievedAt: string,
): Promise<{ artifact: RawArtifact; bytes: Uint8Array }> {
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${requestUrl}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const storage = d1Storage(env, source);
  const artifact = await archiveResponse(storage.archive, {
    sourceId: source.id,
    requestUrl,
    retrievedAt,
    httpStatus: res.status,
    contentType: res.headers.get("content-type") ?? "application/octet-stream",
    sourceVersion,
    body: bytes,
  });
  await storage.recordArtifact(artifact);
  return { artifact, bytes };
}

async function readArchived(env: IngestEnv, sha: string): Promise<Uint8Array> {
  const bytes = await d1Storage(env, MONTHLY_SOURCE).archive.get(sha);
  if (!bytes) throw new Error(`artifact ${sha} is not in the archive`);
  if ((await sha256Hex(bytes)) !== sha) throw new Error(`artifact ${sha} is corrupt`);
  return bytes;
}

/** "2026-12-01T07:08:00Z" -> "2026-12-01 07:08" (the daily list's format, compared as text). */
const minuteOf = (iso: string) => iso.slice(0, 16).replace("T", " ");

export async function runTaric(
  env: IngestEnv,
  step: StepRunner,
  cron: string,
  fetcher: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): Promise<{ monthly: string; deltas: string[] }> {
  const db = env.DUTY_DB;
  const record = (
    source: IngestSource,
    status: "ok" | "unchanged" | "error",
    startedAt: string,
    detail: unknown,
    artifact?: string,
    error?: string,
  ) =>
    db
      .prepare(
        "INSERT INTO ingest_runs (id, source_id, cron, started_at, finished_at, status, artifact, error, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        crypto.randomUUID(),
        source.id,
        cron,
        startedAt,
        now().toISOString(),
        status,
        artifact ?? null,
        error ?? null,
        JSON.stringify(detail),
      )
      .run()
      .then(() => undefined);

  // 1. Monthly extract.
  let monthly: MonthlyState;
  try {
    monthly = await step.do("monthly: check and load", async () => {
      const startedAt = now().toISOString();
      const found = await discoverMonthly(fetcher);
      const loaded = await getState<MonthlyState>(db, "eu.taric.monthly");
      const same =
        loaded &&
        (Object.keys(MONTHLY_FILES) as MonthlyFile[]).every(
          (k) =>
            loaded.files[k]?.nodeId === found.files[k].nodeId &&
            loaded.files[k]?.modified === found.files[k].modified,
        );
      if (loaded && same) {
        await record(MONTHLY_SOURCE, "unchanged", startedAt, { month: loaded.month });
        return loaded;
      }
      const files = {} as MonthlyState["files"];
      const bytes = {} as Record<MonthlyFile, { bytes: Uint8Array; sha256: string }>;
      for (const key of Object.keys(MONTHLY_FILES) as MonthlyFile[]) {
        const ref = found.files[key];
        const res = await fetcher(ref.url, { headers: { "User-Agent": USER_AGENT } });
        const got = await archiveFetched(
          env,
          MONTHLY_SOURCE,
          res,
          ref.url,
          `TARIC ${found.month} ${ref.name} (${ref.modified})`,
          now().toISOString(),
        );
        files[key] = { ...ref, sha256: got.artifact.sha256 };
        bytes[key] = {
          bytes: await readArchived(env, got.artifact.sha256),
          sha256: got.artifact.sha256,
        };
      }
      const created = workbookCreated(bytes.duties.bytes);
      if (!created) throw new Error("The monthly duties workbook has no creation date");
      const asOf = now().toISOString().slice(0, 10);
      const load = parseMonthly(
        bytes,
        `TARIC extract ${created.slice(0, 10)}`,
        created.slice(0, 10),
        asOf,
      );
      await replaceMonthly(db, { ...load, sourceUrl: found.files.duties.url });
      const verifiedAt = now().toISOString();
      let verified = 0;
      const failed: string[] = [];
      for (const key of Object.keys(MONTHLY_FILES) as MonthlyFile[]) {
        const v = await verifyArtifactRows(
          db,
          d1Storage(env, MONTHLY_SOURCE).archive,
          files[key].sha256,
          verifiedAt,
        );
        verified += v.verified;
        failed.push(...v.failed);
      }
      const state: MonthlyState = { month: found.month, files, created };
      await setState(db, "eu.taric.monthly", state, verifiedAt);
      // A new extract already contains every delta published before it was produced.
      await setState(db, "eu.taric.daily", { lastApplied: minuteOf(created) }, verifiedAt);
      const detail = {
        month: found.month,
        created,
        measures: load.measures.length,
        goodsCodes: load.goods.length,
        geoMembers: load.geo.length,
        verified,
        failed: failed.slice(0, 20),
      };
      await record(
        MONTHLY_SOURCE,
        failed.length === 0 ? "ok" : "error",
        startedAt,
        detail,
        files.duties.sha256,
        failed.length === 0 ? undefined : `${failed.length} rows failed verification`,
      );
      return state;
    });
  } catch (err) {
    await step.do("monthly: record failure", () =>
      record(MONTHLY_SOURCE, "error", now().toISOString(), {}, undefined, String(err)),
    );
    throw err;
  }

  // 2. Daily deltas.
  const applied: string[] = [];
  try {
    const pending = await step.do("daily: list", async () => {
      const state = await getState<DailyState>(db, "eu.taric.daily");
      const after = [state?.lastApplied ?? "", minuteOf(monthly.created)].sort().at(-1) ?? "";
      return (await listDailyPublications(fetcher))
        .filter((p) => p > after)
        .slice(0, MAX_DELTAS_PER_RUN);
    });
    if (pending.length === 0) {
      await step.do("daily: none", () =>
        record(DAILY_SOURCE, "unchanged", now().toISOString(), { pending: 0 }),
      );
    }
    for (const pub of pending) {
      await step.do(`daily: ${pub}`, async () => {
        const startedAt = now().toISOString();
        const url = dailyUrl(pub);
        const res = await fetchWithCookies(fetcher, url);
        const got = await archiveFetched(
          env,
          DAILY_SOURCE,
          res,
          url,
          `TARIC daily ${pub}`,
          startedAt,
        );
        const zip = await readArchived(env, got.artifact.sha256);
        const { ops } = parseDaily(zip, got.artifact.sha256, pub);
        const counts = await applyDelta(db, ops, url);
        const v = await verifyArtifactRows(
          db,
          d1Storage(env, DAILY_SOURCE).archive,
          got.artifact.sha256,
          now().toISOString(),
        );
        await setState(db, "eu.taric.daily", { lastApplied: pub }, now().toISOString());
        await record(
          DAILY_SOURCE,
          v.failed.length === 0 ? "ok" : "error",
          startedAt,
          { publication: pub, ...counts, verified: v.verified, failed: v.failed.slice(0, 20) },
          got.artifact.sha256,
          v.failed.length === 0 ? undefined : `${v.failed.length} rows failed verification`,
        );
      });
      applied.push(pub);
    }
  } catch (err) {
    await step.do("daily: record failure", () =>
      record(DAILY_SOURCE, "error", now().toISOString(), { applied }, undefined, String(err)),
    );
    throw err;
  }
  return { monthly: monthly.month, deltas: applied };
}
