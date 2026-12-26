# GitHub Actions integration — MCP-Lint 1.5.0

A copy-ready, read-only GitHub Actions workflow for MCP server maintainers. It checks committed tool snapshots, compares lint findings with an approved baseline, exports diagnostics, and generates a quality SVG. No MCP server is executed in CI.

## 1. Install the workflow

Copy the following **paths** from this example directory into the root of your MCP server repository. Do not overwrite an existing README; copy the badge snippet below instead.

```text
.github/
  workflows/mcp-lint.yml
  mcp-lint-ci/
    .gitignore
    config.json
    package.json
    package-lock.json
    validate-snapshots.mjs
    smoke-test.mjs
mcp/
  tools.json
  tools.baseline.json
examples/mcp-lint/     # optional demo fixtures and demo SVG
```

- Replace `mcp/tools.json` with your own JSON tool snapshot. Supported envelopes: a bare array, `{"tools": [...]}`, or a JSON-RPC response containing `result.tools`. Both files must contain at least one tool, named and with an object-valued input schema.
- Replace `mcp/tools.baseline.json` with the last **reviewed** known-good snapshot. On first adoption, copy a validated current snapshot to the baseline. Do not refresh it in CI.
- If your files live somewhere else, change `MCP_CURRENT` and `MCP_BASELINE` in the workflow. The provided guard accepts JSON, not YAML; convert YAML to JSON if needed.
- The independent npm lockfile allows this workflow to work even if your server is written in Python, Go or another language. Node 24 is installed for MCP-Lint and its locked dependencies. The CLI itself declares Node >=20, but some resolved transitive dependencies require newer Node versions.
- The included config uses the recommended rule profile. Keep the same config for all three commands. Review changes to the config, baseline, lockfile, workflow and guard as carefully as schema changes; consider CODEOWNERS and protected branches.

If you already export your tools to JSON, use that export. Optionally, generate a snapshot locally from a trusted running server (replace the example server command):

```bash
npx --yes mcp-lint@1.5.0 snapshot -o mcp/tools.json --server stdio -- node server.js
```

Review this snapshot before checking it in. This example starts a local server; the provided CI workflow does not.

## 2. Run locally before integrating

From the repository root, using Node.js 24 and npm:

```bash
npm ci --prefix .github/mcp-lint-ci --ignore-scripts --no-audit --no-fund
LINT=./.github/mcp-lint-ci/node_modules/.bin/mcp-lint
CONFIG=.github/mcp-lint-ci/config.json

"$LINT" --version
node .github/mcp-lint-ci/validate-snapshots.mjs mcp/tools.baseline.json mcp/tools.json
"$LINT" check mcp/tools.json --config "$CONFIG" --format json
"$LINT" diff mcp/tools.baseline.json mcp/tools.json --config "$CONFIG" --format json
```

For the unchanged demo fixtures, run the included reproducible smoke test from the root:

```bash
node .github/mcp-lint-ci/smoke-test.mjs
```

This checks expected exit codes, findings and badges. It assumes the demo snapshots are unchanged; after replacing them with real server schemas, use the commands above for your own data.

## 3. Use GitHub Actions

Add the workflow and files to your own repository through your usual reviewed change process. The workflow runs on pull requests, pushes to `main`, and manual dispatch. Change the branch filter if your default branch differs.

| Step | Gate |
| --- | --- |
| Snapshot envelope | Missing, malformed, empty or structurally invalid input fails. |
| Schema check | Exit 0: no errors; exit 1: lint errors or input failure. |
| Regression diff | Exit 0: no introduced errors; exit 1: introduced errors; exit 2: input/command error. |
| SVG badge | Generated even if schema check or diff fails, provided both input envelopes passed. Badge creation failures fail the job. |

Warnings are reported but do not fail this default gate. The absolute schema check rejects **all** current errors; the diff highlights newly introduced diagnostics separately. MCP-Lint 1.5.0 matches diff findings by tool name, rule ID and diagnostic path. This is a lint regression check, **not** a complete backwards-compatible API or semantic contract checker. A schema can change behavior without changing diagnostics, and no claim about live client acceptance is made.

Each run offers a step summary and an artifact called `mcp-lint-results` (14-day retention), including:

- `inputs.txt` — validation status.
- `check.json` — diagnostic array.
- `diff.json` — introduced, fixed and unchanged findings.
- `mcp-lint.svg` — quality score/grade, not workflow success.
- Supporting CLI stdout/stderr files for debugging.

If an input is invalid, only applicable logs are emitted; if a CLI crashes, its JSON file may be incomplete or empty. Check the step result and stderr for the cause. The workflow never treats a failed command as success.

Once the first workflow run has succeeded, configure a required status check named **MCP schema quality** in branch protection/rulesets if desired.

## 4. Add badges to your existing README

### Live CI status (automatically updated by GitHub)

Replace OWNER and REPO; adjust the branch if needed.

```markdown
[![MCP schema quality CI](https://github.com/OWNER/REPO/actions/workflows/mcp-lint.yml/badge.svg?branch=main)](https://github.com/OWNER/REPO/actions/workflows/mcp-lint.yml)
```

### MCP-Lint quality score (actual generated SVG)

A workflow artifact is an authenticated, expiring download, not a stable public README image. To use the actual generated score SVG without granting CI write access, download it from the latest reviewed run, place it in `docs/badges/mcp-lint.svg`, and include it manually in your normal reviewed changes. Alternatively, generate it locally:

```bash
mkdir -p docs/badges
./.github/mcp-lint-ci/node_modules/.bin/mcp-lint badge mcp/tools.json \
  --config .github/mcp-lint-ci/config.json --format svg \
  --label mcp-lint --out docs/badges/mcp-lint.svg
```

Paste this Markdown after the file exists:

```markdown
[![MCP-Lint quality score](docs/badges/mcp-lint.svg)](https://github.com/OWNER/REPO/actions/workflows/mcp-lint.yml)
```

The quality score reflects the saved schema and selected rules, not a security certification or live compatibility test. Refresh the checked-in badge manually when the snapshot changes; it may otherwise become stale. The native CI badge above automatically tracks run status, separately from the numerical grade.

## 5. Try a deliberate regression

The demo contains one tool, `lookup_product`, with valid input and output definitions.

| Fixture | check | diff against demo baseline | badge |
| --- | ---: | ---: | --- |
| `mcp/tools.json` | 0 | 0 | A 100/100 |
| `examples/mcp-lint/tools.regression.json` | 1 | 1 | B 85/100 |
| `examples/mcp-lint/tools.warning.json` | 0 | 0 | A 95/100 |
| `examples/mcp-lint/tools.empty.json` | blocked by guard | skipped | skipped |
| `examples/mcp-lint/tools.malformed.json.example` | blocked by guard | skipped | skipped |

Example commands (the regression commands are expected to return 1; run them separately or inspect the exit code):

```bash
./.github/mcp-lint-ci/node_modules/.bin/mcp-lint check \
  examples/mcp-lint/tools.regression.json --config .github/mcp-lint-ci/config.json
./.github/mcp-lint-ci/node_modules/.bin/mcp-lint diff \
  mcp/tools.baseline.json examples/mcp-lint/tools.regression.json \
  --config .github/mcp-lint-ci/config.json --format json
```

The deliberately invalid property contains `"required": false`; the expected new error is `no-required-false`. The warning-only case removes a property description.

## 6. Security and maintenance

- GitHub token permissions are limited to `contents: read`, with checkout credentials not persisted. No PAT, repository secrets, package publishing, SARIF permission, Git push, automatic commits, or `pull_request_target`.
- Standard GitHub-owned actions are pinned to full commit SHAs. The CLI is pinned to 1.5.0, transitive versions/integrities are in a lockfile, and npm lifecycle scripts are disabled. Keep actions and dependencies reviewed and updated; these measures do not make third-party package code intrinsically trustworthy.
- The artifact upload uses GitHub Actions' artifact mechanism; it does not change repository contents. Use GitHub.com hosted Actions; artifact v4 is not supported on GitHub Enterprise Server.
- The workflow uses the **committed** baseline. If a PR changes both snapshots or the config, the baseline is no longer independent: review or protect these files. Never store secrets, credentials or sensitive examples in tool snapshots or uploaded diagnostics.
- Version 1.5.0's quality implementation can produce 100/100 for an empty list while marking it unmeasured. The explicit non-empty guard prevents that case from reaching the badge.
- To update the baseline, first review the reported differences, then replace the baseline manually in a reviewed change; never copy it automatically before comparison.
- Do not use the generated SVG as an enforcement mechanism. Require the workflow's status instead.

## Version-specific sources

- [MCP-Lint v1.5.0 README](https://github.com/robert19001-cmyk/mcp-lint/blob/v1.5.0/README.md)
- [v1.5.0 changelog](https://github.com/robert19001-cmyk/mcp-lint/blob/v1.5.0/CHANGELOG.md)
- [check implementation](https://github.com/robert19001-cmyk/mcp-lint/blob/v1.5.0/src/cli/commands/check.ts)
- [diff implementation](https://github.com/robert19001-cmyk/mcp-lint/blob/v1.5.0/src/cli/commands/diff.ts)
- [badge implementation](https://github.com/robert19001-cmyk/mcp-lint/blob/v1.5.0/src/cli/commands/badge.ts)
- [quality-score implementation](https://github.com/robert19001-cmyk/mcp-lint/blob/v1.5.0/src/core/quality-score.ts)
- [file loader](https://github.com/robert19001-cmyk/mcp-lint/blob/v1.5.0/src/loaders/file-loader.ts)
- [npm package](https://www.npmjs.com/package/mcp-lint/v/1.5.0)

The upstream repository exercises this example on GitHub Actions. Copy only the files in this example directory to your own project.
