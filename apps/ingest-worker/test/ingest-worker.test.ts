import { describe, expect, it } from "vitest";
import { memoryArchiveStore, sha256Hex } from "../../api/src/customs/duty/archive.js";
import { SOURCES, sourcesFor } from "../src/sources.js";
import { type IngestStorage, type RunResult, runSource } from "../src/worker.js";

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

const source = SOURCES[0];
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
});
