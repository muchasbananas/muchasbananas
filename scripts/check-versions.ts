/**
 * Checks the version rules in VERSIONING.md against git (see versions.ts).
 *
 *   bun run check:versions                 # a branch: against its merge base with origin/main
 *   bun run check:versions --base HEAD^1   # main after a merge: against the previous main commit
 *
 * The head is the working tree. `--main <ref>` defaults to origin/main, or to the base when
 * HEAD is origin/main. A missing ref is an error, never a skip: fetch more history instead.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { bumpProblems, type Versions } from "./versions.js";

const ROOT = resolve(import.meta.dirname, "..");
const git = (...args: string[]) =>
  execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** `read` returns null for a missing file; only apps/api/package.json may be missing. */
function versionsAt(read: (path: string) => string | null): Versions {
  const json = (p: string) => {
    const text = read(p);
    if (text === null) throw new Error(`${p} is missing`);
    return JSON.parse(text);
  };
  const api = read("apps/api/package.json");
  return {
    release: { root: json("package.json").version, web: json("apps/web/package.json").version },
    // Null at a commit from before the API moved into this repository.
    api: api === null ? null : (JSON.parse(api) as { version: string }).version,
    data: json("rules/manifest.json").rulesetVersion,
  };
}

function commit(ref: string): string {
  try {
    return git("rev-parse", "--verify", `${ref}^{commit}`);
  } catch {
    console.error(
      `check:versions: cannot resolve ${ref}. Fetch more history (fetch-depth: 2 on main).`,
    );
    process.exit(2);
  }
}

const head = commit("HEAD");
let base = arg("base");
if (!base) {
  const mergeBase = git("merge-base", "HEAD", commit("origin/main"));
  base = mergeBase === head ? "HEAD^1" : mergeBase;
}
const baseSha = commit(base);
const mainRef = arg("main") ?? (commit("origin/main") === head ? base : "origin/main");
const mainSha = commit(mainRef);

const atRef = (sha: string) =>
  versionsAt((p) =>
    git("ls-tree", "--name-only", sha, "--", p) ? git("show", `${sha}:${p}`) : null,
  );
const changed = [
  ...git("diff", "--name-only", baseSha).split("\n"),
  ...git("ls-files", "--others", "--exclude-standard").split("\n"),
].filter(Boolean);

const problems = bumpProblems({
  changed,
  base: atRef(baseSha),
  main: atRef(mainSha),
  head: versionsAt((p) => {
    const file = resolve(ROOT, p);
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  }),
});

if (problems.length > 0) {
  console.error(`check:versions against ${base} (main ${mainRef}):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(
  `check:versions: ok against ${base} (main ${mainRef}), ${changed.length} changed file(s)`,
);
