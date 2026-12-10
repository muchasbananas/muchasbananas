# Versioning

Muchas Bananas carries three versions: one release for the website, one for the API, and one data version that both serve. Every page footer and the API's `/health` show their release, the data version and the build; every API response carries `X-API-Version` and `X-Ruleset-Version` headers.

| What | Scheme | Example | Where it is set |
|---|---|---|---|
| **Website release**: the site and its bundled documentation | [SemVer](https://semver.org) with `-rc.N` before a release | `1.0.0-rc.1`, `1.0.0`, `1.1.0` | `version` in the root `package.json`, mirrored in `apps/web/package.json` |
| **API release**: the quote engine behind `api.muchasbananas.com` | [SemVer](https://semver.org) with `-rc.N` before a release | `0.6.3`, `0.7.0`, `1.0.0` | `version` in `apps/api/package.json` |
| **Data**: the published legal and fiscal facts | CalVer `YYYY.MM.DD`; `.N` for a second release on one day; `-rc.N` for a candidate | `2026.12.05`, `2026.12.05.1` | `rulesetVersion` in `rules/manifest.json` |
| **Build**: one deploy | UTC timestamp and short commit | `2026-12-05 19:52 UTC`, `715f0c4` | Added automatically by the deploy workflows |

Both releases live in this one repository and deploy from `main`, each with its own number.

## Where it shows

- **Website:** the header badge shows the website release; hover it for the full line, or click it to open the commit. The footer shows `v1.0.0-rc.1 · built 2026-12-05 19:52 UTC · commit 715f0c4 · data 2026.12.05`.
- **API:**
  - `/health` returns `version` (the API release), `build.time`, `build.commit` and `rulesetVersion`.
  - Every response carries `X-API-Version` and `X-Ruleset-Version`.
  - OpenAPI `info.version` is the API release; `info.x-ruleset-version` is the data version.

## When to bump a release

**Website.** Before 1.0.0 is released, every merge that changes what the site serves bumps the candidate: `1.0.0-rc.1` → `1.0.0-rc.2`. After that, the same MAJOR/MINOR/PATCH rules as below apply to what the site publishes.

**API.** The API uses major version zero while the BananaOptics MVP is in development. Bump the minor version for new capabilities or breaking contract changes and the patch version for compatible fixes. The API keeps the existing `/v1` route during the MVP. (The earlier API preview was numbered `1.0.0-rc.12`; the change to `0.1.0` was a one-time reset. Existing tags keep their original versions. Select the target release explicitly if a tool sorts those tags by SemVer.)

Publish API `1.0.0` when adopters can rely on the API contract. After that:

- **MAJOR:** a breaking change to the API contract, such as a removed or renamed field, a changed meaning, or a request that used to be valid and is now rejected. A new major also gets a new URL prefix (`/v2`).
- **MINOR:** a backwards-compatible addition, such as a new optional field, endpoint, warning code, or jurisdiction.
- **PATCH:** a fix that does not change the contract.

A release is a git tag on the merge commit: `vX.Y.Z` (or `vX.Y.Z-rc.N`) for the website, `api-vX.Y.Z` for the API.

## When to bump the data version

Any change to a published fact (a rate, threshold, scope, date or ID format) sets `rulesetVersion` to the date of the change. A second data release on the same day appends `.1`, `.2`, … A value change is a data release, not a software release, unless the contract changes too.

## Checks

`bun run check:versions` checks these rules against git:

- Code the website serves changed (`apps/web/src`, `apps/web/public`, or `apps/api/src/customs`, whose warning registry and evidence modules the site renders): the website release must be later than at the merge base and later than main's.
- Code the API serves changed (`apps/api/src`, `apps/api/wrangler.jsonc`): the same for the API release.
- A file under `rules/` changed: the same for `rulesetVersion`.
- The root and `apps/web` `package.json` must carry one website release.

The deploy workflows run the check against the previous main commit before they deploy. Run it against the current main branch before merging a release change. It cannot see other open PRs, so take numbers free after those too (AGENTS.md, checklist item 12).
