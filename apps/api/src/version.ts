import pkg from "../package.json";

// Release version of the API (SemVer, with -rc.N before a release). Single source of truth:
// apps/api/package.json. The website has its own release in the root package.json. See VERSIONING.md.
export const APP_VERSION: string = pkg.version;

// Injected at deploy time with `wrangler deploy --define` (see the deploy
// workflow). Absent in tests and local runs, which report null.
declare const __BUILD_TIME__: string | undefined;
declare const __GIT_SHA__: string | undefined;

export const BUILD_TIME: string | null = typeof __BUILD_TIME__ === "string" ? __BUILD_TIME__ : null;
export const GIT_SHA: string | null = typeof __GIT_SHA__ === "string" ? __GIT_SHA__ : null;
