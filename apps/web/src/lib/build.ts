import { execSync } from "node:child_process";
import pkg from "../../../../package.json";
import { RULES_MANIFEST } from "./rules";

// Evaluated once per static build. See VERSIONING.md.
function commit(): string | null {
  const fromCi = process.env.GITHUB_SHA;
  if (fromCi) return fromCi.slice(0, 7);
  try {
    return execSync("git rev-parse --short=7 HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

const builtAt = new Date();

export const BUILD_INFO = {
  version: pkg.version,
  builtAt: builtAt.toISOString(),
  // "2026-12-05 19:52 UTC"
  builtAtLabel: `${builtAt.toISOString().slice(0, 16).replace("T", " ")} UTC`,
  commit: commit(),
  dataVersion: RULES_MANIFEST.rulesetVersion,
};

export const BUILD_SUMMARY = [
  `v${BUILD_INFO.version}`,
  `built ${BUILD_INFO.builtAtLabel}`,
  BUILD_INFO.commit ? `commit ${BUILD_INFO.commit}` : null,
  `data ${BUILD_INFO.dataVersion}`,
]
  .filter(Boolean)
  .join(" · ");
