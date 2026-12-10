import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  agreementProblems,
  bumpProblems,
  compareData,
  compareRelease,
  type Versions,
} from "../versions.js";

const ROOT = resolve(import.meta.dirname, "../..");
const read = (p: string) => JSON.parse(readFileSync(resolve(ROOT, p), "utf8"));

const v = (release: string, data: string, api = "0.6.2"): Versions => ({
  release: { root: release, web: release },
  api,
  data,
});

describe("version rules (VERSIONING.md)", () => {
  it("keeps the root and apps/web package.json on one release version", () => {
    const repo: Versions = {
      release: {
        root: read("package.json").version,
        web: read("apps/web/package.json").version,
      },
      api: read("apps/api/package.json").version,
      data: read("rules/manifest.json").rulesetVersion,
    };
    expect(agreementProblems(repo)).toEqual([]);
  });

  it("fails when one package.json drifts from the others", () => {
    const drift = v("1.0.0-rc.4", "2026.12.05.1");
    drift.release.web = "1.0.0-rc.3";
    expect(agreementProblems(drift)).toEqual([
      "apps/web/package.json is 1.0.0-rc.3, root is 1.0.0-rc.4",
    ]);
    expect(agreementProblems(v("1.0.0-rc4", "2026.12.05"))).toHaveLength(1);
    expect(agreementProblems(v("1.0.0-rc.4", "2026-12-05"))).toHaveLength(1);
  });

  it("orders release candidates before their release, and data .N and -rc.N releases", () => {
    expect(compareRelease("1.0.0-rc.10", "1.0.0-rc.9")).toBe(1);
    expect(compareRelease("1.0.0", "1.0.0-rc.9")).toBe(1);
    expect(compareRelease("1.0.0-rc.4", "1.0.0-rc.4")).toBe(0);
    expect(compareRelease("1.0.0", "1.0.0")).toBe(0);
    expect(compareData("2026.12.05.1", "2026.12.05.1")).toBe(0);
    expect(compareData("2026.12.05.1", "2026.12.05")).toBe(1);
    expect(compareData("2026.12.05.10", "2026.12.05.2")).toBe(1);
    expect(compareData("2026.12.06", "2026.12.05.3")).toBe(1);
    expect(compareData("2026.12.05-rc.1", "2026.12.05")).toBe(-1);
  });

  const base = v("1.0.0-rc.3", "2026.12.05");

  it("requires a data bump when a file under rules/ changes", () => {
    const changed = ["rules/overlays/vat-and-deminimis.json"];
    expect(bumpProblems({ changed, base, main: base, head: base })).toEqual([
      "1 file(s) under rules/ changed, e.g. rules/overlays/vat-and-deminimis.json, but rulesetVersion is still 2026.12.05: bump it",
    ]);
    const bumped = v("1.0.0-rc.3", "2026.12.05.1");
    expect(bumpProblems({ changed, base, main: base, head: bumped })).toEqual([]);
    // The manifest alone (the bump itself) needs nothing more.
    expect(
      bumpProblems({ changed: ["rules/manifest.json"], base, main: base, head: bumped }),
    ).toEqual([]);
  });

  it("requires a release bump when served code changes, and none for tests and docs", () => {
    const changed = ["apps/web/src/lib/evidence-highlight.ts"];
    expect(bumpProblems({ changed, base, main: base, head: base })[0]).toMatch(
      /website serves changed.*website release is still 1\.0\.0-rc\.3/,
    );
    const head = v("1.0.0-rc.4", "2026.12.05");
    expect(bumpProblems({ changed, base, main: base, head })).toEqual([]);
    const notServed = [
      "apps/api/test/evidence.test.ts",
      "docs/review-findings.md",
      "AGENTS.md",
      ".github/workflows/deploy.yml",
    ];
    expect(bumpProblems({ changed: notServed, base, main: base, head: base })).toEqual([]);
  });

  it("fails a version another PR already took on main (parallel PR collision)", () => {
    // #39, #43 and #44 each claimed rc.4 from rc.3; #39 and #44 each claimed data .1.
    const main = v("1.0.0-rc.4", "2026.12.05.1");
    const head = v("1.0.0-rc.4", "2026.12.05.1");
    const changed = ["apps/web/src/lib/rules.ts", "rules/evidence/claims/IL.json"];
    expect(bumpProblems({ changed, base, main, head })).toEqual([
      "the website release 1.0.0-rc.4 is not after main's 1.0.0-rc.4: another PR took it; take the next free one",
      "rulesetVersion 2026.12.05.1 is not after main's 2026.12.05.1: another PR took it; take the next free one",
    ]);
    expect(bumpProblems({ changed, base, main, head: v("1.0.0-rc.5", "2026.12.05.2") })).toEqual(
      [],
    );
  });

  it("fails on main when a merge carried a colliding version unchanged", () => {
    // After the second rc.4 PR merges cleanly, main's previous commit already has rc.4.
    const previous = v("1.0.0-rc.4", "2026.12.05.1");
    const changed = ["apps/web/src/pages/evidence/view.astro"];
    expect(bumpProblems({ changed, base: previous, main: previous, head: previous })).toHaveLength(
      1,
    );
  });

  it("fails a version that goes backwards", () => {
    const head = v("1.0.0-rc.2", "2026.12.04");
    expect(bumpProblems({ changed: [], base, main: base, head })).toEqual([
      "the website release 1.0.0-rc.2 is earlier than the base's 1.0.0-rc.3",
      "rulesetVersion 2026.12.04 is earlier than the base's 2026.12.05",
    ]);
  });

  it("requires an API release bump when API code changes, and a website bump for the engine modules the site renders", () => {
    const head = v("1.0.0-rc.3", "2026.12.05");
    expect(bumpProblems({ changed: ["apps/api/src/worker.ts"], base, main: base, head })).toEqual([
      "1 file(s) the API serves changed, e.g. apps/api/src/worker.ts, but the API release is still 0.6.2: bump it",
    ]);
    expect(
      bumpProblems({
        changed: ["apps/api/src/worker.ts"],
        base,
        main: base,
        head: v("1.0.0-rc.3", "2026.12.05", "0.6.3"),
      }),
    ).toEqual([]);
    const customs = ["apps/api/src/customs/warnings.ts"];
    expect(
      bumpProblems({
        changed: customs,
        base,
        main: base,
        head: v("1.0.0-rc.3", "2026.12.05", "0.6.3"),
      }),
    ).toEqual([
      "1 file(s) the website serves changed, e.g. apps/api/src/customs/warnings.ts, but the website release is still 1.0.0-rc.3: bump it",
    ]);
    expect(
      bumpProblems({
        changed: customs,
        base,
        main: base,
        head: v("1.0.0-rc.4", "2026.12.05", "0.6.3"),
      }),
    ).toEqual([]);
  });

  it("fails an API release another PR already took on main, or one that goes backwards", () => {
    const main = v("1.0.0-rc.3", "2026.12.05", "0.6.3");
    const head = v("1.0.0-rc.3", "2026.12.05", "0.6.3");
    expect(bumpProblems({ changed: ["apps/api/src/index.ts"], base, main, head })).toEqual([
      "the API release 0.6.3 is not after main's 0.6.3: another PR took it; take the next free one",
    ]);
    expect(
      bumpProblems({ changed: [], base, main: base, head: v("1.0.0-rc.3", "2026.12.05", "0.6.1") }),
    ).toEqual(["the API release 0.6.1 is earlier than the base's 0.6.2"]);
  });

  it("accepts any API release when the base has no API yet, and requires one at the head", () => {
    const noApi: Versions = { ...base, api: null };
    const changed = ["apps/api/src/index.ts", "apps/api/package.json"];
    expect(bumpProblems({ changed, base: noApi, main: noApi, head: base })).toEqual([]);
    expect(bumpProblems({ changed, base: noApi, main: noApi, head: noApi })).toEqual([
      "apps/api/package.json has no version",
    ]);
  });
});
