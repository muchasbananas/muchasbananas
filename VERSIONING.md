# Versioning

Muchas Bananas carries two independent versions. Every page footer and the API's `/health` show both plus the build; every API response carries `X-API-Version` and `X-Ruleset-Version` headers.

| What | Scheme | Example | Where it is set |
|---|---|---|---|
| **Release**: the public website | [SemVer](https://semver.org) with `-rc.N` before a release | `1.0.0-rc.1`, `1.0.0`, `1.1.0` | `version` in the root `package.json`, mirrored in `apps/web` |
| **Data**: the published legal and fiscal facts | CalVer `YYYY.MM.DD`; `.N` for a second release on one day; `-rc.N` for a candidate | `2026.12.05`, `2026.12.05.1` | `rulesetVersion` in `rules/manifest.json` |
| **Build**: one deploy | UTC timestamp and short commit | `2026-12-05 19:52 UTC`, `715f0c4` | Added automatically by the build and deploy workflow |

The private engine releases independently. Its API and ruleset versions are reported by the live service.

## Where it shows

- **Website:** the header badge shows the release; hover it for the full line, or click it to open the commit. The footer shows `v1.0.0-rc.1 · built 2026-12-05 19:52 UTC · commit 715f0c4 · data 2026.12.05`.
- **API:**
  - `/health` returns `version`, `build.time`, `build.commit` and `rulesetVersion`.
  - Every response carries `X-API-Version` and `X-Ruleset-Version`.
  - OpenAPI `info.version` is the release; `info.x-ruleset-version` is the data version.

## When to bump the release

Before 1.0.0 is released, every merge that changes behaviour or the contract bumps the candidate: `1.0.0-rc.1` → `1.0.0-rc.2`. After that:

- **MAJOR:** a breaking change to the API contract, such as a removed or renamed field, a changed meaning, or a request that used to be valid and is now rejected. A new major also gets a new URL prefix (`/v2`).
- **MINOR:** a backwards-compatible addition, such as a new optional field, endpoint, warning code, or jurisdiction.
- **PATCH:** a fix that does not change the contract.

A release is a git tag `vX.Y.Z` (or `vX.Y.Z-rc.N`) on the merge commit.

## When to bump the data version

Any change to a published fact (a rate, threshold, scope, date or ID format) sets `rulesetVersion` to the date of the change. A second data release on the same day appends `.1`, `.2`, … A value change is a data release, not a software release, unless the contract changes too.

## Checks

`bun run check:versions` checks these rules against git. Served code changed (`apps/web/src`, `apps/web/public`): the release must be later than at the merge base and later than main's. A file under `rules/` changed: the same for `rulesetVersion`. The two `package.json` files must carry one release. The deploy workflow runs the check against the previous main commit before it deploys. It cannot see other open PRs, so take numbers free after those too (AGENTS.md, checklist item 12).
