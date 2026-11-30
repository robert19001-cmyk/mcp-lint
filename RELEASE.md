# Release

The maintainer publishes. An agent does not tag, npm publish, or registry publish unless asked in that turn.

## Current public release

Repository version is `1.0.4`. Git tag `v1.0.4` is the release commit. Git tag `v1.0.3` stays commit `4601e11`. Git tag `v1.0.2` stays commit `95bc1b2`. Git tag `v1.0.1` stays commit `8369a23`. Git tag `v1.0.0` stays commit `27e4251`. Git tag `v0.9.0` stays commit `25d3453`. Git tag `v0.8.0` stays commit `7133dfc`. npm `1.0.3` is the previous registry release. npm `1.0.1` and npm `1.0.2` were not published. Homepage and registry `websiteUrl` are https://mcp-lint-alpha.vercel.app/.

Unreleased work stays under `## [Unreleased]` in `CHANGELOG.md`. Do not bump `package.json` until the release commit.

## Gate before a version bump

- `npx tsc --noEmit`
- `npx vitest run`
- `npm pack --dry-run` and a smoke run of `node dist/index.js --version`
- README, CHANGELOG, and `server.json` `version` fields match
- `server.json` description stays at or under 100 characters
- No new client claim without a rule test
- Site copy matches the version if the release changes the proof page

## Publish order (automated)

Releases are published by `.github/workflows/release.yml` on every push to `main`:

1. Bump with `npm version patch|minor|major`. The `version` script copies the version into `server.json`.
2. Move the `## [Unreleased]` notes in `CHANGELOG.md` under `## [<version>] — <date>`.
3. Push or merge to `main`. When `package.json` has a version that npm does not have yet, the workflow:
   - runs build, tests, `--version` smoke and `npm pack --dry-run`,
   - publishes to npm with Trusted Publishing (OIDC) and provenance, no token stored,
   - creates tag `v<version>` and a GitHub Release with the CHANGELOG section,
   - publishes `server.json` to the MCP Registry with `mcp-publisher login github-oidc`.
4. If the version is already on npm, nothing is published. A missing tag, GitHub Release, or MCP Registry entry for that version is filled in.
5. The site rebuilds by itself: Vercel (Git integration) and GitHub Pages (`site.yml`) build from `main`. The page should read its version from the build (`VITE_MCP_LINT_VERSION`), not from hard-coded text.
6. The VS Code extension and Docker image stay unpublished unless the maintainer asks.

One-time setup: npm Trusted Publisher for `robert19001-cmyk/mcp-lint`, workflow `release.yml`. A `NPM_TOKEN` secret is only a fallback.

## Compatibility

Patch and minor versions keep commands, flags, SDK export paths, MCP tool names, and the existing `check --format json` shape. The audit report schema is versioned on its own. Breaking that schema requires a new `schemaVersion` and a changelog note.
