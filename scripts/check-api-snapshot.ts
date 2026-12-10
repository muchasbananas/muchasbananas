/**
 * Fails while the engine snapshot this site is built from is not the live API's release.
 *
 *   bun run check:api-snapshot
 *
 * The warning catalogue, the evidence modules and the rule data in this repository are exported
 * from the private engine (`bun scripts/export-public.ts <this checkout>` there), which records the
 * engine release and data version in apps/web/src/reference/api-snapshot.json. This check compares
 * them with https://api.muchasbananas.com/health. A mismatch means the API changed after the last
 * export: export again and review the diff. An unreachable API is an error, never a skip.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface EngineVersions {
  version: string;
  rulesetVersion: string;
}

export const HEALTH_URL = "https://api.muchasbananas.com/health";

/** Each way the snapshot differs from the live API, in words. Empty when they match. */
export function snapshotProblems(snapshot: EngineVersions, live: EngineVersions): string[] {
  const problems: string[] = [];
  if (snapshot.version !== live.version) {
    problems.push(`release: snapshot ${snapshot.version}, live API ${live.version}`);
  }
  if (snapshot.rulesetVersion !== live.rulesetVersion) {
    problems.push(`data: snapshot ${snapshot.rulesetVersion}, live API ${live.rulesetVersion}`);
  }
  return problems;
}

if (import.meta.main) {
  const path = resolve(import.meta.dirname, "../apps/web/src/reference/api-snapshot.json");
  const snapshot = JSON.parse(readFileSync(path, "utf8")) as EngineVersions;
  const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${HEALTH_URL} returned HTTP ${res.status}`);
  const live = (await res.json()) as EngineVersions;
  const problems = snapshotProblems(snapshot, live);
  if (problems.length > 0) {
    console.error(
      [
        "The engine snapshot is not the live API's release:",
        ...problems.map((p) => `- ${p}`),
        "In the engine repository, run `bun scripts/export-public.ts <this checkout>`, review the diff, and commit it here.",
      ].join("\n"),
    );
    process.exit(1);
  }
  console.log(
    `Engine snapshot matches the live API (${live.version}, data ${live.rulesetVersion}).`,
  );
}
