/**
 * The version rules in VERSIONING.md, as pure functions. `check-versions.ts` feeds them from git.
 *
 * - The root and apps/web package.json carry the website release; apps/api/package.json carries
 *   the API release.
 * - A change to code the website serves bumps the website release; a change to code the API
 *   serves bumps the API release; a change under rules/ bumps rulesetVersion.
 * - A bumped version is later than the base's and later than main's: two parallel PRs that both
 *   claim the next number collide, and the second must take the one after.
 */

export interface Versions {
  /** The website release: `version` in the root and apps/web package.json. */
  release: { root: string; web: string };
  /** The API release: `version` in apps/api/package.json. Null in a tree without the API. */
  api: string | null;
  /** `rulesetVersion` in rules/manifest.json. */
  data: string;
}

/**
 * Paths whose change alters what the website serves. The site renders the engine's evidence and
 * warning modules (apps/api/src/customs), so a change there moves the website release too.
 */
const WEB_SERVED = [/^apps\/web\/src\//, /^apps\/web\/public\//, /^apps\/api\/src\/customs\//];
/** Paths whose change alters what the API serves: the API release must move. */
const API_SERVED = [/^apps\/api\/src\//, /^apps\/api\/wrangler\.jsonc$/];
/** Paths whose change alters published data: rulesetVersion must move. */
const DATA = [/^rules\/(?!manifest\.json$)/];

const RELEASE_RE = /^(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/;
const DATA_RE = /^(\d{4})\.(\d{2})\.(\d{2})(?:\.(\d+))?(?:-rc\.(\d+))?$/;

/** Sort keys: a candidate (-rc.N) sorts before its release. */
function releaseKey(v: string): number[] | null {
  const m = RELEASE_RE.exec(v);
  if (!m) return null;
  const [, major, minor, patch, rc] = m;
  return [Number(major), Number(minor), Number(patch), rc === undefined ? Infinity : Number(rc)];
}

function dataKey(v: string): number[] | null {
  const m = DATA_RE.exec(v);
  if (!m) return null;
  const [, y, mo, d, n, rc] = m;
  return [
    Number(y),
    Number(mo),
    Number(d),
    Number(n ?? 0),
    rc === undefined ? Infinity : Number(rc),
  ];
}

function compareKeys(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

export function compareRelease(a: string, b: string): number {
  const ka = releaseKey(a);
  const kb = releaseKey(b);
  if (!ka || !kb) throw new Error(`not a release version: ${ka ? b : a}`);
  return compareKeys(ka, kb);
}

export function compareData(a: string, b: string): number {
  const ka = dataKey(a);
  const kb = dataKey(b);
  if (!ka || !kb) throw new Error(`not a data version: ${ka ? b : a}`);
  return compareKeys(ka, kb);
}

/** The website package.json versions agree, and every version is well formed. */
export function agreementProblems(v: Versions): string[] {
  const problems: string[] = [];
  const { root, web } = v.release;
  if (!releaseKey(root)) problems.push(`root package.json version "${root}" is not SemVer`);
  if (web !== root) problems.push(`apps/web/package.json is ${web}, root is ${root}`);
  if (v.api !== null && !releaseKey(v.api)) {
    problems.push(`apps/api/package.json version "${v.api}" is not SemVer`);
  }
  if (!dataKey(v.data)) problems.push(`rulesetVersion "${v.data}" is not CalVer`);
  return problems;
}

export interface BumpInput {
  /** Files that differ between the base and the head. */
  changed: string[];
  /** Versions at the merge base (on main after a merge: the previous main commit). */
  base: Versions;
  /** Versions at the current tip of main. Equal to `base` when checking main itself. */
  main: Versions;
  /** Versions being checked. */
  head: Versions;
}

interface Line {
  /** The version's name in messages. */
  name: string;
  /** Paths whose change requires a bump. */
  paths: RegExp[];
  /** What those paths are, for the message. */
  what: string;
  version: (v: Versions) => string | null;
  compare: (a: string, b: string) => number;
}

const LINES: Line[] = [
  {
    name: "the website release",
    paths: WEB_SERVED,
    what: "file(s) the website serves",
    version: (v) => v.release.root,
    compare: compareRelease,
  },
  {
    name: "the API release",
    paths: API_SERVED,
    what: "file(s) the API serves",
    version: (v) => v.api,
    compare: compareRelease,
  },
  {
    name: "rulesetVersion",
    paths: DATA,
    what: "file(s) under rules/",
    version: (v) => v.data,
    compare: compareData,
  },
];

/** Changed paths that require a bump, and whether the head bumped past both base and main. */
export function bumpProblems({ changed, base, main, head }: BumpInput): string[] {
  const problems = agreementProblems(head);
  if (problems.length > 0) return problems;
  if (head.api === null) return ["apps/api/package.json has no version"];

  for (const line of LINES) {
    const h = line.version(head) as string;
    const b = line.version(base);
    const m = line.version(main);
    // A version the base does not have yet (the API arriving in this tree) starts fresh.
    if (b === null) continue;
    const hits = changed.filter((f) => line.paths.some((re) => re.test(f)));
    if (hits.length > 0) {
      const why = `${hits.length} ${line.what} changed, e.g. ${hits[0]}`;
      if (line.compare(h, b) <= 0) {
        problems.push(`${why}, but ${line.name} is still ${h}: bump it`);
      } else if (m !== null && line.compare(h, m) <= 0) {
        problems.push(
          `${line.name} ${h} is not after main's ${m}: another PR took it; take the next free one`,
        );
      }
    }
    if (line.compare(h, b) < 0) problems.push(`${line.name} ${h} is earlier than the base's ${b}`);
  }
  return problems;
}
