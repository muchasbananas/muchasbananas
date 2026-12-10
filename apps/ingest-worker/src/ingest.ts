/**
 * One ingest run of one source: fetch, archive every new response unmodified in R2
 * (raw/<sha256>), record it in D1. The Worker entry (worker.ts) runs this inside a Workflow step.
 */
import {
  type ArchiveStore,
  archiveResponse,
  r2ArchiveStore,
  sha256Hex,
} from "../../api/src/customs/duty/archive.js";
import type { RawArtifact } from "../../api/src/customs/duty/model.js";
import type { IngestSource } from "./sources.js";

export interface IngestEnv {
  DUTY_DB: D1Database;
  /** Private: every artifact. */
  RAW_ARCHIVE: R2Bucket;
  /** Public (raw.muchasbananas.com): a copy of the artifacts whose licence allows it. */
  RAW_PUBLIC: R2Bucket;
}

/**
 * Jurisdictions whose source licence allows republishing the raw files (docs/duty-matrix-design.md
 * §7.4, confirmed by the owner 2026-12-10): GB (Open Government Licence v3.0), EU (Commission
 * Decision 2011/833/EU; europa.eu content CC BY 4.0) and JP (Public Data License 1.0). US, CA, CH
 * and SG stay private until their terms are confirmed.
 */
export const PUBLIC_ARCHIVE_JURISDICTIONS: ReadonlySet<IngestSource["jurisdiction"]> = new Set([
  "EU",
  "GB",
  "JP",
]);

export interface RunResult {
  sourceId: string;
  status: "ok" | "unchanged" | "error";
  artifact?: RawArtifact;
  error?: string;
}

/** The storage one run needs; the Worker binds it to D1 and R2, tests to fakes. */
export interface IngestStorage {
  archive: ArchiveStore;
  lastArtifact(sourceId: string): Promise<string | null>;
  recordArtifact(artifact: RawArtifact): Promise<void>;
  recordRun(
    run: RunResult & { cron: string; startedAt: string; finishedAt: string },
  ): Promise<void>;
}

export async function runSource(
  source: IngestSource,
  cron: string,
  storage: IngestStorage,
  fetcher: typeof fetch,
  now: () => Date = () => new Date(),
): Promise<RunResult> {
  const startedAt = now().toISOString();
  let result: RunResult;
  try {
    const res = await fetcher(source.url, { headers: { "User-Agent": "muchasbananas-ingest" } });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${source.url}`);
    const body = new Uint8Array(await res.arrayBuffer());
    const sha = await sha256Hex(body);
    if ((await storage.lastArtifact(source.id)) === sha) {
      result = { sourceId: source.id, status: "unchanged" };
    } else {
      const artifact = await archiveResponse(storage.archive, {
        sourceId: source.id,
        requestUrl: source.url,
        retrievedAt: startedAt,
        httpStatus: res.status,
        contentType: res.headers.get("content-type") ?? "application/octet-stream",
        sourceVersion: source.sourceVersion(body),
        body,
      });
      await storage.recordArtifact(artifact);
      result = { sourceId: source.id, status: "ok", artifact };
    }
  } catch (err) {
    result = { sourceId: source.id, status: "error", error: String(err) };
  }
  await storage.recordRun({ ...result, cron, startedAt, finishedAt: now().toISOString() });
  return result;
}

/** Writes to the private archive, and to the public one too when `publish` is set. */
export function mirroredArchiveStore(
  primary: ArchiveStore,
  mirror: ArchiveStore,
  publish: boolean,
): ArchiveStore {
  return {
    get: (sha256) => primary.get(sha256),
    async put(sha256, bytes, contentType) {
      await primary.put(sha256, bytes, contentType);
      if (publish) await mirror.put(sha256, bytes, contentType);
    },
  };
}

export function d1Storage(env: IngestEnv, source: IngestSource): IngestStorage {
  return {
    archive: mirroredArchiveStore(
      r2ArchiveStore(env.RAW_ARCHIVE),
      r2ArchiveStore(env.RAW_PUBLIC),
      PUBLIC_ARCHIVE_JURISDICTIONS.has(source.jurisdiction),
    ),
    async lastArtifact(sourceId) {
      const row = await env.DUTY_DB.prepare(
        "SELECT sha256 FROM raw_artifacts WHERE source_id = ? ORDER BY retrieved_at DESC LIMIT 1",
      )
        .bind(sourceId)
        .first<{ sha256: string }>();
      return row?.sha256 ?? null;
    },
    async recordArtifact(a) {
      await env.DUTY_DB.prepare(
        "INSERT OR IGNORE INTO raw_artifacts (sha256, source_id, request_url, retrieved_at, http_status, content_type, bytes, source_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
        .bind(
          a.sha256,
          a.sourceId,
          a.requestUrl,
          a.retrievedAt,
          a.httpStatus,
          a.contentType,
          a.bytes,
          a.sourceVersion,
        )
        .run();
    },
    async recordRun(r) {
      await env.DUTY_DB.prepare(
        "INSERT INTO ingest_runs (id, source_id, cron, started_at, finished_at, status, artifact, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
        .bind(
          crypto.randomUUID(),
          r.sourceId,
          r.cron,
          r.startedAt,
          r.finishedAt,
          r.status,
          r.artifact?.sha256 ?? null,
          r.error ?? null,
        )
        .run();
    },
  };
}
