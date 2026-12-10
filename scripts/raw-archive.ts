/**
 * The raw archive on a local disk, for tools and review (the ingest Worker uses R2):
 *
 *   bun scripts/raw-archive.ts put <file> --source <id> --url <requestUrl> [--version <v>] [--type <mime>]
 *       stores the file unmodified at <archive>/raw/<sha256> and prints its RawArtifact row
 *   bun scripts/raw-archive.ts capture <sha256> '<locator JSON>'
 *       capture from the archived file: prints the verbatim text at the locator
 *   bun scripts/raw-archive.ts verify <provenance.json>
 *       verifies every entry ({ artifact, locator, extractedText, mustContain? }); exits 1 on any failure
 *
 * The archive directory is --archive <dir>, else $RAW_ARCHIVE_DIR, else ./.raw-archive.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  type ArchiveStore,
  archiveKey,
  archiveResponse,
  captureFromArchive,
  verifyProvenance,
} from "../apps/api/src/customs/duty/archive.js";
import { LocatorSchema, ProvenanceSchema } from "../apps/api/src/customs/duty/model.js";

export function directoryArchiveStore(dir: string): ArchiveStore {
  const path = (sha: string) => join(dir, archiveKey(sha));
  return {
    async get(sha) {
      return existsSync(path(sha)) ? new Uint8Array(readFileSync(path(sha))) : null;
    },
    async put(sha, bytes) {
      if (existsSync(path(sha))) return;
      mkdirSync(dirname(path(sha)), { recursive: true });
      writeFileSync(path(sha), bytes);
    },
  };
}

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

async function main(): Promise<number> {
  const store = directoryArchiveStore(
    resolve(flag("--archive") ?? process.env.RAW_ARCHIVE_DIR ?? ".raw-archive"),
  );
  const [cmd, a, b] = args;
  if (cmd === "put" && a) {
    const source = flag("--source");
    const url = flag("--url");
    if (!source || !url) throw new Error("put needs --source and --url");
    const artifact = await archiveResponse(store, {
      sourceId: source,
      requestUrl: url,
      retrievedAt: new Date().toISOString(),
      httpStatus: 200,
      contentType: flag("--type") ?? "application/octet-stream",
      sourceVersion: flag("--version") ?? null,
      body: new Uint8Array(readFileSync(a)),
    });
    console.log(JSON.stringify(artifact, null, 2));
    return 0;
  }
  if (cmd === "capture" && a && b) {
    const out = await captureFromArchive(store, a, LocatorSchema.parse(JSON.parse(b)));
    if (!out.ok) {
      console.error(out.problem);
      return 1;
    }
    console.log(out.extractedText);
    return 0;
  }
  if (cmd === "verify" && a) {
    const entries = JSON.parse(readFileSync(a, "utf8")) as unknown[];
    let failed = 0;
    for (const [i, raw] of entries.entries()) {
      const p = ProvenanceSchema.pick({ artifact: true, locator: true, extractedText: true }).parse(
        raw,
      );
      const must = (raw as { mustContain?: string[] }).mustContain;
      const problems = await verifyProvenance(store, p, must);
      for (const problem of problems) console.error(`#${i}: ${problem}`);
      if (problems.length > 0) failed++;
    }
    console.log(`${entries.length - failed} of ${entries.length} verified`);
    return failed > 0 ? 1 : 0;
  }
  console.error("usage: bun scripts/raw-archive.ts put|capture|verify ... (see header)");
  return 2;
}

if (import.meta.main) process.exit(await main());
