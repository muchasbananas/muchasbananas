# Contributing

Thank you for helping. Muchas Bananas publishes customs, tax and compliance facts, and the code that turns them into quotes. Every fact must rest on an official source, so most contributions are corrections.

## Report a wrong fact

You do not need to know any code. Use the "Suggest a correction" link on the page, or [open a correction issue](https://github.com/MuchasBananas/muchasbananas/issues/new?template=correction.yml). Say which value is wrong, what it should be, and where the official source says so (a link to the government or legal page, and the words on it).

We check the source ourselves and reply on the issue, whether or not the correction is confirmed.

## Send a pull request

1. Fork the repository and create a branch.
2. Install and check:

   ```sh
   bun install --frozen-lockfile
   bun run test
   bun run typecheck
   bun run lint
   bun run check:evidence
   bun run --cwd apps/web build
   bun run check:versions
   ```

3. Follow the evidence standard in [AGENTS.md](./AGENTS.md): every displayed value needs an official source, a pinpoint, a verbatim quote and an archived copy. Never weaken or skip a check to make it pass.
4. Bump the versions your change needs ([VERSIONING.md](./VERSIONING.md)): `rulesetVersion` for a change under `rules/`, the website or API release for code they serve.
5. Open the pull request. Link the issue it fixes and list the source, pinpoint, quote, version in force and access date for each changed fact.

The Checks workflow runs on your pull request. It has no access to the deploy secrets.

## Who merges what

- **Data and evidence corrections** (changes under `rules/` and the text that states the corrected fact): the maintainers' agents check every changed value against its source again, and merge the pull request when it passes every evidence check.
- **Changes to code, checks, CI or `AGENTS.md`**: these wait for the owner's review. An agent will not merge them.

A pull request that mixes both waits for the owner. Keeping a data correction in its own pull request gets it merged sooner.

## License

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public License v3.0 only](./LICENSE).
