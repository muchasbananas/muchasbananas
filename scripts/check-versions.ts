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
import { readFileSync } from "node:fs";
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

function versionsAt(read: (path: string) => string): Versions {
  const version = (p: string) => (JSON.parse(read(p)) as { version: string }).version;
  return {
    release: {
      root: version("package.json"),
      api: version("apps/api/package.json"),
      web: version("apps/web/package.json"),
    },
    data: (JSON.parse(read("rules/manifest.json")) as { rulesetVersion: string }).rulesetVersion,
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

const atRef = (sha: string) => versionsAt((p) => git("show", `${sha}:${p}`));
const changed = [
  ...git("diff", "--name-only", baseSha).split("\n"),
  ...git("ls-files", "--others", "--exclude-standard").split("\n"),
].filter(Boolean);

const problems = bumpProblems({
  changed,
  base: atRef(baseSha),
  main: atRef(mainSha),
  head: versionsAt((p) => readFileSync(resolve(ROOT, p), "utf8")),
});

if (problems.length > 0) {
  console.error(`check:versions against ${base} (main ${mainRef}):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(
  `check:versions: ok against ${base} (main ${mainRef}), ${changed.length} changed file(s)`,
);
