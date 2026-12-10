/**
 * Ingest sources and their schedules. Phase 0 archives raw snapshots only; parsing into measures
 * is phase 1. A source runs on the cron named by `cron`, fetches `url`, and archives the response
 * when its bytes differ from the last archived snapshot of that source.
 *
 * Sources with an edition- or file-specific URL (CA, CH, SG, JP, EU monthly extract) need URL
 * discovery from their index page first, and GB needs the developer-portal OAuth client and a
 * Workflow for its ~16.8k calls. Both come with phase 1 (docs/duty-matrix-design.md §4).
 */
export interface IngestSource {
  id: string;
  jurisdiction: "EU" | "GB" | "US" | "JP" | "CA" | "SG" | "CH";
  cron: string;
  url: string;
  /** How the source names its version, read from the response (null when it does not). */
  sourceVersion: (body: Uint8Array) => string | null;
}

export const SOURCES: IngestSource[] = [
  {
    id: "us.hts.exportList",
    jurisdiction: "US",
    cron: "0 7 * * *",
    url: "https://hts.usitc.gov/reststop/exportList?from=0101&to=9999&format=JSON&styles=false",
    sourceVersion: () => null,
  },
];

export const sourcesFor = (cron: string) => SOURCES.filter((s) => s.cron === cron);
