# Release

The protected release workflow publishes verified releases.

## Current public release

See the [latest GitHub Release](https://github.com/robert19001-cmyk/mcp-lint/releases/latest) and [npm package](https://www.npmjs.com/package/mcp-lint). The homepage and Registry website URL are https://mcp-lint-alpha.vercel.app/.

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
the tested digest and the current `main` SHA. For a package release, the workflow
rechecks the GitHub tag, release notes and manifest asset before staging and
again after preview verification, immediately before promotion. New approved
product manifests declare the GitHub notes format and require the synchronized
limitations block. For a partially
completed release, the protected workflow reconciles the remote state before
continuing. It records publish intent before submitting npm or
Registry changes. An accepted or uncertain submission is followed only by bounded
read retries. Integrity or authorization failures stop recovery.

When npm, GitHub Release and MCP Registry already match the approved artifact,
the website recovery workflow verifies the original run, tag and manifest. It
can stage and promote that exact site after an operations-only change on
`main`. It uses the same protected `release` environment and stop switch.
Keep the original version and archive bytes when resuming.

Configure npm Trusted Publishing for `robert19001-cmyk/mcp-lint`, workflow
`release.yml`, environment `release`. The environment also needs the Vercel
project and team IDs and the appropriate protected Vercel credential. Before
a public push, verify that Git-triggered site deployment cannot bypass this
workflow. VS Code and Docker publishing are separate.

## Compatibility

Patch and minor versions keep commands, flags, SDK export paths, MCP tool names, and the existing `check --format json` shape. The audit report schema is versioned on its own. Breaking that schema requires a new `schemaVersion` and a changelog note.
