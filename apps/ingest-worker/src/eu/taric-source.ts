/**
 * Where the TARIC files are and how to fetch them (observed 2026-12-10):
 *
 * - Monthly extract: CIRCABC library of group "TARIC and Quota data and information", folder
 *   "TARIC data/<year>/<NN - Month>". The REST listing
 *   `/service/circabc/spaces/<id>/children?guest=true` and the public download
 *   `/sd/a/<node id>/<file name>` need no login.
 * - Daily delta: `daily_publications.jsp` lists publications as
 *   `taric_management.jsp?publicationDate=<YYYY-MM-DD HH:MM>&message=extract`; that URL answers
 *   with two redirects that set and need a session cookie, then a ZIP of XLSX files.
 */
import {
  forEachXlsxRow,
  type XlsxRow,
  zipEntry,
  zipEntryNames,
} from "../../../api/src/customs/duty/xlsx.js";
import {
  type ArtifactContext,
  dailyMeasure,
  goodsTree,
  monthlyExclusion,
  monthlyGeoMember,
  monthlyMeasure,
  type TaricGeoMember,
  type TaricGoodsCode,
  type TaricMeasure,
} from "./taric.js";
import { withExclusions } from "./taric-store.js";

export const CIRCABC = "https://circabc.europa.eu";
/** Library folder "TARIC data". */
export const TARIC_DATA_FOLDER = "64db9d0f-e7c9-4084-afe9-f47e70e53c10";
export const DAILY_LIST =
  "https://ec.europa.eu/taxation_customs/dds2/taric/daily_publications.jsp?Lang=en";
const DAILY_BASE = "https://ec.europa.eu/taxation_customs/dds2/taric/";
export const USER_AGENT = "muchasbananas-ingest (+https://muchasbananas.com)";

/** The monthly files the ingest reads. */
export const MONTHLY_FILES = {
  duties: "Duties Import 01-99.xlsx",
  exclusions: "Measure exclusions.xlsx",
  geo: "Geographical areas composition.xlsx",
  nomenclature: "Nomenclature EN.xlsx",
} as const;
export type MonthlyFile = keyof typeof MONTHLY_FILES;

interface CircabcNode {
  id: string;
  name: string;
  type: string;
  properties?: { modified?: string };
}

async function listFolder(fetcher: typeof fetch, id: string): Promise<CircabcNode[]> {
  const url = `${CIRCABC}/service/circabc/spaces/${id}/children?guest=true&language=en&limit=200&page=1&order=modified_DESC&folderOnly=false&fileOnly=false`;
  const res = await fetcher(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`HTTP ${res.status} listing CIRCABC folder ${id}`);
  // The listing is JSON with trailing commas.
  const text = (await res.text()).replace(/,(\s*[}\]])/g, "$1");
  return (JSON.parse(text) as { data: CircabcNode[] }).data;
}

export interface MonthlyFileRef {
  name: string;
  nodeId: string;
  modified: string;
  url: string;
}

/**
 * The latest month folder that holds all monthly files: "<year>/<NN - Month>". Returns the folder
 * name ("2026/12 - December") and the file references.
 */
export async function discoverMonthly(
  fetcher: typeof fetch,
): Promise<{ month: string; files: Record<MonthlyFile, MonthlyFileRef> }> {
  const years = (await listFolder(fetcher, TARIC_DATA_FOLDER))
    .filter((n) => /^\d{4}$/.test(n.name))
    .sort((a, b) => b.name.localeCompare(a.name));
  for (const year of years.slice(0, 2)) {
    const months = (await listFolder(fetcher, year.id))
      .filter((n) => /^\d{2} - /.test(n.name))
      .sort((a, b) => b.name.localeCompare(a.name));
    for (const month of months) {
      const children = await listFolder(fetcher, month.id);
      const files: Partial<Record<MonthlyFile, MonthlyFileRef>> = {};
      for (const [key, name] of Object.entries(MONTHLY_FILES) as [MonthlyFile, string][]) {
        const node = children.find((c) => c.name === name);
        if (node) {
          files[key] = {
            name,
            nodeId: node.id,
            modified: node.properties?.modified ?? "",
            url: `${CIRCABC}/sd/a/${node.id}/${encodeURIComponent(name)}`,
          };
        }
      }
      if (Object.keys(files).length === Object.keys(MONTHLY_FILES).length) {
        return {
          month: `${year.name}/${month.name}`,
          files: files as Record<MonthlyFile, MonthlyFileRef>,
        };
      }
    }
  }
  throw new Error("No CIRCABC month folder holds all TARIC monthly files");
}

/** Publication times listed on the daily publications page, oldest first ("2026-12-09 19:20"). */
export async function listDailyPublications(fetcher: typeof fetch): Promise<string[]> {
  const res = await fetcher(DAILY_LIST, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${DAILY_LIST}`);
  const html = await res.text();
  const pubs = [
    ...html.matchAll(/publicationDate=(\d{4}-\d{2}-\d{2} \d{2}:\d{2})&(?:amp;)?message=extract/g),
  ].map((m) => m[1] ?? "");
  return [...new Set(pubs)].sort();
}

export const dailyUrl = (pub: string) =>
  `${DAILY_BASE}taric_management.jsp?publicationDate=${encodeURIComponent(pub).replace(/%3A/g, ":")}&message=extract`;

/** Follows redirects by hand, carrying the cookies each response sets. */
export async function fetchWithCookies(
  fetcher: typeof fetch,
  url: string,
  maxRedirects = 5,
): Promise<Response> {
  const cookies = new Map<string, string>();
  let current = url;
  for (let i = 0; i <= maxRedirects; i++) {
    const res = await fetcher(current, {
      redirect: "manual",
      headers: {
        "User-Agent": USER_AGENT,
        ...(cookies.size > 0 && {
          Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        }),
      },
    });
    const setCookies =
      typeof res.headers.getSetCookie === "function"
        ? res.headers.getSetCookie()
        : (res.headers.get("set-cookie") ?? "").split(/,(?=[^;]+=)/);
    for (const c of setCookies) {
      const pair = /^\s*([^=;\s]+)=([^;]*)/.exec(c);
      if (pair?.[1]) cookies.set(pair[1], pair[2] ?? "");
    }
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      current = new URL(location, current).toString();
      continue;
    }
    return res;
  }
  throw new Error(`Too many redirects from ${url}`);
}

const collect = (bytes: Uint8Array) => {
  const rows: XlsxRow[] = [];
  forEachXlsxRow(bytes, (r) => {
    rows.push(r);
    return undefined;
  });
  return rows;
};

/** The column headers the parsers rely on (taric.ts); a change in the source fails the load. */
export const DUTIES_HEADER =
  "Goods code|Add code|Order No.|Start date|End date|RED_IND|Origin|Measure type|Legal base|Duty|Origin code|Meas. type code";
export const EXCLUSIONS_HEADER =
  "Goods code|Add code|Order No.|Start date|End date|Origin|Measure type|Excluded country code|Origin code|Meas. type code|Excluded country";
export const GEO_HEADER =
  "Country group|Start date|Language|Abbrev.|Country group descr.|Member country|Abbrev.|Description|Mbship start date|Mbship end date|End date";
export const NOMENCLATURE_HEADER =
  "Goods code|Start date|End date|Language|Hier. Pos.|Indent|Description|Descr. start date";

function assertHeader(row: XlsxRow, expected: string, file: string) {
  const got = [...row.cells.values()].join("|");
  if (got !== expected) throw new Error(`Unexpected columns in ${file}: ${got}`);
}

export interface MonthlyLoad {
  measures: TaricMeasure[];
  goods: TaricGoodsCode[];
  geo: TaricGeoMember[];
}

/** Parses the archived monthly files into the rows to load (in scope only). */
export function parseMonthly(
  files: Record<MonthlyFile, { bytes: Uint8Array; sha256: string }>,
  versionId: string,
  applicableFrom: string,
  asOf: string,
): MonthlyLoad {
  const ctx = (f: MonthlyFile): ArtifactContext => ({
    artifact: files[f].sha256,
    versionId,
    applicableFrom,
  });
  const measures: TaricMeasure[] = [];
  forEachXlsxRow(files.duties.bytes, (r) => {
    if (r.row === 1) assertHeader(r, DUTIES_HEADER, MONTHLY_FILES.duties);
    const m = monthlyMeasure(r, ctx("duties"));
    if (m) measures.push(m);
    return undefined;
  });
  const exclusions: { nativeKey: string; excluded: string }[] = [];
  forEachXlsxRow(files.exclusions.bytes, (r) => {
    if (r.row === 1) assertHeader(r, EXCLUSIONS_HEADER, MONTHLY_FILES.exclusions);
    const e = monthlyExclusion(r);
    if (e) exclusions.push(e);
    return undefined;
  });
  const geo: TaricGeoMember[] = [];
  forEachXlsxRow(files.geo.bytes, (r) => {
    if (r.row === 1) assertHeader(r, GEO_HEADER, MONTHLY_FILES.geo);
    const g = monthlyGeoMember(r, ctx("geo"));
    if (g) geo.push(g);
    return undefined;
  });
  const nomenclature = collect(files.nomenclature.bytes);
  if (nomenclature[0])
    assertHeader(nomenclature[0], NOMENCLATURE_HEADER, MONTHLY_FILES.nomenclature);
  const goods = goodsTree(nomenclature, ctx("nomenclature"), asOf);
  return { measures: withExclusions(measures, exclusions), goods, geo };
}

/** When the extract was produced: the workbook's dcterms:created ("2026-12-01T07:08:00Z"). */
export function workbookCreated(xlsx: Uint8Array): string | null {
  const core = zipEntry(xlsx, "docProps/core.xml");
  if (!core) return null;
  return /<dcterms:created[^>]*>([^<]+)</.exec(new TextDecoder().decode(core))?.[1] ?? null;
}

/** Parses a daily delta ZIP: the measure operations in scope, in file order. */
export function parseDaily(zip: Uint8Array, sha256: string, publication: string) {
  const entry = zipEntryNames(zip).find((n) => /^Measures_\d{8}_\d{4}\.xlsx$/.test(n));
  if (!entry) throw new Error("The daily delta has no Measures sheet");
  const book = zipEntry(zip, entry);
  if (!book) throw new Error(`Cannot read ${entry}`);
  const header = collect(book)[0];
  const expected =
    "GOODS CODE|ADD_CODE|ORD_NUMB|START_DATE|DESCR_START_DATE|END_DATE|RED_IND|REGULATION|DUTY|GEOGR_AREA|MEAS_TYP_ID|PUBLISH|REC_SEQ_NUM";
  const got = header ? [...header.cells.values()].join("|") : "";
  if (got !== expected) throw new Error(`Unexpected daily Measures columns: ${got}`);
  const ctx: ArtifactContext = {
    artifact: sha256,
    entry,
    versionId: `TARIC daily ${publication}`,
    applicableFrom: publication.slice(0, 10),
  };
  const ops: NonNullable<ReturnType<typeof dailyMeasure>>[] = [];
  forEachXlsxRow(book, (r) => {
    const op = dailyMeasure(r, ctx);
    if (op) ops.push(op);
    return undefined;
  });
  return { entry, ops };
}
