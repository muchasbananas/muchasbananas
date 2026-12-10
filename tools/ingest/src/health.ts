import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Manifest, ManifestSchema } from "../../../apps/api/src/customs/schemas.js";

export interface FeedHealthCheckItem {
  feedId: string;
  status: "ok" | "stale" | "error";
  ageDays: number;
  maxAgeDays: number;
  lastUpdated: string;
  sourceUrl: string;
}

export interface HealthReport {
  checkedAt: string;
  rulesetVersion: string;
  healthy: boolean;
  staleFeeds: string[];
  errorFeeds: string[];
  feeds: FeedHealthCheckItem[];
}

export const DEFAULT_MAX_AGE_DAYS: Record<string, number> = {
  fx: 3,
  "eu-xi": 14,
  "uk-gt": 14,
  usitc: 14,
  "usitc-ch99": 14,
  openfda: 30,
  "japan-html": 30,
  "canada-cbsa": 30,
};

export function evaluateFeedHealth(
  manifest: Manifest,
  nowIso: string = new Date().toISOString(),
  maxAgeOverrides: Record<string, number> = {},
): HealthReport {
  const nowMs = Date.parse(nowIso);
  if (Number.isNaN(nowMs)) {
    throw new RangeError(`Invalid nowIso timestamp: ${nowIso}`);
  }

  const feeds: FeedHealthCheckItem[] = [];
  const staleFeeds: string[] = [];
  const errorFeeds: string[] = [];

  for (const [feedId, entry] of Object.entries(manifest.feedHealth)) {
    const updatedMs = Date.parse(entry.lastUpdated);
    const ageDays = Number.isNaN(updatedMs)
      ? Number.POSITIVE_INFINITY
      : Math.max(0, (nowMs - updatedMs) / (1000 * 60 * 60 * 24));
    const maxAgeDays = maxAgeOverrides[feedId] ?? DEFAULT_MAX_AGE_DAYS[feedId] ?? 14;

    let effectiveStatus: "ok" | "stale" | "error" = entry.status;
    if (entry.status === "error") {
      errorFeeds.push(feedId);
    } else if (entry.status === "stale" || ageDays > maxAgeDays) {
      effectiveStatus = "stale";
      staleFeeds.push(feedId);
    }

    feeds.push({
      feedId,
      status: effectiveStatus,
      ageDays: Number.isFinite(ageDays) ? Number(ageDays.toFixed(2)) : -1,
      maxAgeDays,
      lastUpdated: entry.lastUpdated,
      sourceUrl: entry.sourceUrl,
    });
  }

  return {
    checkedAt: nowIso,
    rulesetVersion: manifest.rulesetVersion,
    healthy: staleFeeds.length === 0 && errorFeeds.length === 0,
    staleFeeds,
    errorFeeds,
    feeds,
  };
}

// CLI entrypoint
if (import.meta.main) {
  const manifestPath = resolve(process.cwd(), "rules/manifest.json");
  const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
  const manifest = ManifestSchema.parse(raw);
  const report = evaluateFeedHealth(manifest);

  console.log(`RulePack Health (${report.rulesetVersion}) @ ${report.checkedAt}`);
  for (const feed of report.feeds) {
    const icon = feed.status === "ok" ? "OK" : feed.status.toUpperCase();
    console.log(
      `  [${icon}] ${feed.feedId} — age ${feed.ageDays}d (max ${feed.maxAgeDays}d) — ${feed.lastUpdated}`,
    );
  }

  if (!report.healthy) {
    console.error(
      `Health check FAILED: stale=[${report.staleFeeds.join(", ")}] error=[${report.errorFeeds.join(", ")}]`,
    );
    process.exit(1);
  }
}
