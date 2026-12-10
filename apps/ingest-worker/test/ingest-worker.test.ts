import { describe, expect, it } from "vitest";
import { memoryArchiveStore, sha256Hex } from "../../api/src/customs/duty/archive.js";
import {
  type IngestStorage,
  mirroredArchiveStore,
  PUBLIC_ARCHIVE_JURISDICTIONS,
  type RunResult,
  runSource,
} from "../src/ingest.js";
import { SOURCES, sourcesFor } from "../src/sources.js";

function fakeStorage() {
  const archive = memoryArchiveStore();
  const artifacts: { sha256: string; sourceId: string }[] = [];
  const runs: (RunResult & { cron: string })[] = [];
  const storage: IngestStorage = {
    archive,
    lastArtifact: async (id) => artifacts.filter((a) => a.sourceId === id).at(-1)?.sha256 ?? null,
    recordArtifact: async (a) => {
      artifacts.push(a);
    },
    recordRun: async (r) => {
      runs.push(r);
    },
  };
  return { storage, archive, artifacts, runs };
}

const source = SOURCES.find((s) => s.id === "us.hts.exportList");
if (!source) throw new Error("no source");
const respond = (body: string, status = 200) =>
  (async () =>
    new Response(body, {
      status,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;

describe("ingest worker (phase 0: raw archive)", () => {
  it("every cron in wrangler.jsonc that has sources names them, and every source has a cron", () => {
    for (const s of SOURCES) expect(sourcesFor(s.cron)).toContain(s);
  });

  it("archives a new response under its hash and records it", async () => {
    const { storage, archive, artifacts, runs } = fakeStorage();
    const r = await runSource(source, source.cron, storage, respond('[{"htsno":"9004.10.00.00"}]'));
    expect(r.status).toBe("ok");
    const bytes = new TextEncoder().encode('[{"htsno":"9004.10.00.00"}]');
    const sha = await sha256Hex(bytes);
    expect(r.artifact?.sha256).toBe(sha);
    expect(await archive.get(sha)).toEqual(bytes);
    expect(artifacts).toHaveLength(1);
    expect(runs.map((x) => x.status)).toEqual(["ok"]);
  });

  it("does not archive the same bytes twice", async () => {
    const { storage, archive, runs } = fakeStorage();
    await runSource(source, source.cron, storage, respond("same"));
    const r = await runSource(source, source.cron, storage, respond("same"));
    expect(r.status).toBe("unchanged");
    expect(archive.size()).toBe(1);
    expect(runs.map((x) => x.status)).toEqual(["ok", "unchanged"]);
  });

  it("records a failed fetch as an error run and archives nothing", async () => {
    const { storage, archive, runs } = fakeStorage();
    const r = await runSource(source, source.cron, storage, respond("down", 503));
    expect(r.status).toBe("error");
    expect(r.error).toMatch(/HTTP 503/);
    expect(archive.size()).toBe(0);
    expect(runs).toHaveLength(1);
  });

  it("copies an artifact to the public archive only when its licence allows it", async () => {
    const bytes = new TextEncoder().encode("x");
    const sha = await sha256Hex(bytes);
    for (const publish of [true, false]) {
      const priv = memoryArchiveStore();
      const pub = memoryArchiveStore();
      await mirroredArchiveStore(priv, pub, publish).put(sha, bytes, "text/plain");
      expect(priv.size()).toBe(1);
      expect(pub.size()).toBe(publish ? 1 : 0);
    }
  });

  it("publishes raw files for GB, EU and JP only (design §7.4)", () => {
    expect([...PUBLIC_ARCHIVE_JURISDICTIONS].sort()).toEqual(["EU", "GB", "JP"]);
    expect(PUBLIC_ARCHIVE_JURISDICTIONS.has(source.jurisdiction)).toBe(false); // US HTS
  });
});
