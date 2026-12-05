/**
 * The version rules in VERSIONING.md, as pure functions. `check-versions.ts` feeds them from git.
 *
 * - The root, apps/api and apps/web package.json carry the same release version.
 * - A change to served code bumps the release; a change under rules/ bumps rulesetVersion.
 * - A bumped version is later than the base's and later than main's: two parallel PRs that both
 *   claim the next number collide, and the second must take the one after.
 */

export interface Versions {
  /** `version` in the root, apps/api and apps/web package.json. */
  release: { root: string; api: string; web: string };
  /** `rulesetVersion` in rules/manifest.json. */
  data: string;
}

/** Paths whose change alters what the API or website serves: the release must move. */
const SERVED = [/^apps\/api\/src\//, /^apps\/web\/src\//, /^apps\/web\/public\//];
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

/** The three package.json versions agree and are well formed. */
export function agreementProblems(v: Versions): string[] {
  const problems: string[] = [];
  const { root, api, web } = v.release;
  if (!releaseKey(root)) problems.push(`root package.json version "${root}" is not SemVer`);
  if (api !== root) problems.push(`apps/api/package.json is ${api}, root is ${root}`);
  if (web !== root) problems.push(`apps/web/package.json is ${web}, root is ${root}`);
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

/** Changed paths that require a bump, and whether the head bumped past both base and main. */
export function bumpProblems({ changed, base, main, head }: BumpInput): string[] {
  const problems = agreementProblems(head);
  if (problems.length > 0) return problems;

  const served = changed.filter((f) => SERVED.some((re) => re.test(f)));
  if (served.length > 0) {
    const why = `${served.length} served file(s) changed, e.g. ${served[0]}`;
    if (compareRelease(head.release.root, base.release.root) <= 0) {
      problems.push(`${why}, but the release is still ${head.release.root}: bump it`);
    } else if (compareRelease(head.release.root, main.release.root) <= 0) {
      problems.push(
        `release ${head.release.root} is not after main's ${main.release.root}: another PR took it; take the next free one`,
      );
    }
  }

  const data = changed.filter((f) => DATA.some((re) => re.test(f)));
  if (data.length > 0) {
    const why = `${data.length} file(s) under rules/ changed, e.g. ${data[0]}`;
    if (compareData(head.data, base.data) <= 0) {
      problems.push(`${why}, but rulesetVersion is still ${head.data}: bump it`);
    } else if (compareData(head.data, main.data) <= 0) {
      problems.push(
        `rulesetVersion ${head.data} is not after main's ${main.data}: another PR took it; take the next free one`,
      );
    }
  }

  if (compareRelease(head.release.root, base.release.root) < 0) {
    problems.push(`release ${head.release.root} is earlier than the base's ${base.release.root}`);
  }
  if (compareData(head.data, base.data) < 0) {
    problems.push(`rulesetVersion ${head.data} is earlier than the base's ${base.data}`);
  }
  return problems;
}
