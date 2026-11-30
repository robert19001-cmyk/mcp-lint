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

## Protected release workflow

A release candidate commits its synchronized version, changelog, README and approved
`release-facts.json` together. Prepare the version in a dedicated release branch
with `node scripts/prepare-version.mjs --apply`. The audit is the source of release
facts. The candidate build verifies CI for the exact `main` commit, tests the site
in a browser, audits dependencies, scans tracked files and artifacts for secrets, and
produces a manifest covering the npm tarball, Registry metadata and site artifact.

Use the `Release` workflow with the selected full `main` SHA and `publish=false`
to build and check without publishing. A separate dispatch with
`verify_access=true` and `publish=false` checks Vercel project access from the
protected `release` environment with a read-only request.

Publication from a dispatch with `publish=true` or a release-facts change on
`main` requires `RELEASE_PIPELINE_ENABLED=true` in the protected environment.
Package releases publish the tested tarball through npm Trusted Publishing,
verify the GitHub Release, publish the MCP Registry entry using GitHub OIDC, and
then stage, verify and promote the Vercel artifact. Vercel promotion requires
the tested digest and the current `main` SHA. Reconcile npm, GitHub, Registry
and Vercel before retrying a partially completed release.

Configure npm Trusted Publishing for `robert19001-cmyk/mcp-lint`, workflow
`release.yml`, environment `release`. The environment also needs the Vercel
project and team IDs and the appropriate protected Vercel credential. Before
a public push, verify that Git-triggered site deployment cannot bypass this
workflow. VS Code and Docker publishing are separate.

## Compatibility

Patch and minor versions keep commands, flags, SDK export paths, MCP tool names, and the existing `check --format json` shape. The audit report schema is versioned on its own. Breaking that schema requires a new `schemaVersion` and a changelog note.
