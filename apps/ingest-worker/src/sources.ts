/**
 * Ingest sources and their schedules. A source runs on the cron named by `cron`. An "archive"
 * source fetches `url` and archives the response when its bytes differ from the last archived
 * snapshot of that source; EU TARIC is parsed into D1 (eu/taric-run.ts).
 *
 * Sources with an edition- or file-specific URL (CA, CH, SG, JP, EU monthly extract) need URL
 * discovery from their index page first, and GB needs the developer-portal OAuth client and a
 * Workflow for its ~16.8k calls. Both come with phase 1 (docs/duty-matrix-design.md §4).
 */
export interface IngestSource {
  id: string;
  /**
   * How a run works: "archive" fetches `url` and archives it (phase 0); "eu.taric" runs the TARIC
   * ingest (eu/taric-run.ts), which archives, parses and loads into D1; "us.hts" archives `url`
   * and loads the export into D1 (us/hts-run.ts).
   */
  run?: "archive" | "eu.taric" | "us.hts";
  jurisdiction: "EU" | "GB" | "US" | "JP" | "CA" | "SG" | "CH";
  cron: string;
  url: string;
  /** How the source names its version, read from the response (null when it does not). */
  sourceVersion: (body: Uint8Array) => string | null;
}

export const SOURCES: IngestSource[] = [
  {
    id: "eu.taric",
    run: "eu.taric",
    jurisdiction: "EU",
    // Daily deltas are published Mon-Fri after 19:00 CET; each run also checks for a new monthly
    // extract.
    cron: "30 19 * * 1-5",
    url: "https://ec.europa.eu/taxation_customs/dds2/taric/daily_publications.jsp?Lang=en",
    sourceVersion: () => null,
  },
  {
    id: "us.hts.exportList",
    run: "us.hts",
    jurisdiction: "US",
    cron: "0 7 * * *",
    url: "https://hts.usitc.gov/reststop/exportList?from=0101&to=9999&format=JSON&styles=false",
    sourceVersion: () => null,
  },
];

export const sourcesFor = (cron: string) => SOURCES.filter((s) => s.cron === cron);
