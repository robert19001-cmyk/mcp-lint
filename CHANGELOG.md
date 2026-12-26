## [Unreleased]

### Added

- Draft models from labeled MCP calls with `outcome learn` and test separate recordings with `outcome holdout` and combine checks with `outcome gate`. Try the free Studio preview locally in your browser. The hosted service is built separately from the CLI.

- Compare modeled recovery across MCP tool lists and search for repairs with `outcome diff`. Identify critical response fields and pairs with `outcome audit`. Both commands support CI gates, summaries and report verification. The SDK exposes `diffRecovery` and `auditRecovery` under `mcp-lint/outcome`.

### Fixed

- Preserve declared `outputSchema` in serialized tool snapshots. Recapture older snapshots before comparing response guarantees.

## [1.5.0] — 2026-12-24

### Added

- `badge` renders a README badge (SVG or Markdown) from the quality score of one or more snapshot files: `--format svg|markdown`, `--out`, `--label`, `--href` with `{name}` expansion. Grades map to fixed colours; the SVG is deterministic and dependency-free.
- `rank` turns saved snapshots into a scoreboard — tools, errors, warnings, score, grade — sorted by `score|errors|warnings|tools`, in terminal, Markdown, or JSON. Names collide safely across directories.
- `schema/object-keywords` checks that `properties` maps names to schemas and `required` is an array of unique strings.

### Changed

- Rules tolerate boolean and nullable property subschemas: client-specific rules and depth walks skip non-object properties instead of crashing.
- The quick-check API tracks a best-effort daily quota per instance and validates `body.tools` as an array; no payment service is connected.

## [1.4.0] — 2026-12-01

### Added

- Plan a recovery strategy or counterexample from the outcomes consistent with recorded observations using `outcome plan` or `planOutcomeTrace`.
- Check a saved strategy or counterexample against a supplied model and trace using `outcome verify` or `verifyOutcomePlan`. CI can require a verified strategy.

### Changed

- Document trace replay using the example where a record-specific read confirms the result of an acknowledged write.
### Fixed

- Preserve negation when a tool name is quoted in a saved error reply.


## [1.3.0] — 2026-12-01

### Added

- Assess an observed sequence of actions with the Outcome SDK to distinguish a confirmed goal, an excluded goal, uncertainty, and a trace that conflicts with the model.
- Verify stored strategy and counterexample graphs against a supplied finite model.
- Assess saved traces through the CLI and the read-only MCP tool. CI can require an observed goal confirmation while retaining the assessment JSON.

### Fixed

- Preserve caller context, structured results, and declared result contracts when scoring samples through the MCP server.
- Flag conflicting retry safety claims even when the recorded response has no text.
- Keep timed-out writes uncertain when the reply gives argument guidance. A mention of an idempotency key no longer establishes safe replay.
- Start the stdio server from the registry package arguments and use patched dependency minimums for the MCP SDK, Zod, Ajv, and Vitest.

## [1.2.0] — 2026-12-01

### Added

- Add the opt-in `mcp-lint/outcome` SDK entry point for finite-state recovery strategies, counterexamples and bounded capability recommendations.

### Fixed

- Update the locked MCP SDK dependency `cross-spawn` to 7.1.2 for the Windows batch-file argument handling fix (GHSA-ghv9-86vm-4v8m).

## [1.1.0] — 2026-11-30

### Added
- Every rule carries evidence: category (spec, client, heuristic, unverified), sources, spec revision, verification date, confidence, and a minimal repro. `explain` and the MCP server show it. A rule may default to error only with spec or documented client evidence.
- `schema/root-object`: inputSchema must have `type: "object"` at the root. A non-object outputSchema is a warning, since spec 2026-07-28 allows it.
- `recover` reports `scorer: "recovery-v2"`, per-verdict counts, and per-sample assessments: verdict, next step, recovery tool, durability, execution state, retry safety, confidence, and quoted evidence. The 1.0.x fields are unchanged.
- Recovery files and the MCP tool accept `agent` (extra tools, shell, fileEdit, browser, human) and tool hints. New findings include `recover/retry-unsafe`, `recover/unknown-state`, `recover/human-handoff`, and `recover/no-next-step`.
- `mcp-lint responses <file>` checks recorded tools/call results: structuredContent against outputSchema, missing structuredContent, content block shape, text mirror, and status consistency. SDK export `mcp-lint/responses`.
- Tools files may be `{ "tools": [...] }` or a JSON-RPC `tools/list` response.

### Changed
- `valid-json-schema-subset` no longer flags nested `anyOf`, `oneOf`, or `allOf`. Root-level composition stays an error (Anthropic API rejects it). `not`, `if/then/else`, and other strict-mode-only keywords are warnings.
- `openai/strict-types` accepts `integer` and flags only names that are not JSON Schema types, for every client.
- `openai/no-additional-properties` checks nested objects and is a warning, since strict mode is opt-in.
- Errors became warnings where no primary source shows a hard failure: `no-content-encoding`, `no-recursive-refs`, `cursor/no-default-without-type` (which also stops flagging values constrained by anyOf, $ref, enum, or const), `annotations/readonly-conflict`, `tool-name/server-collision`, and a tool name with a dot or 65–128 characters. `annotations/destructive-unmarked` is info when the hint is missing, because the spec default is destructive.
- A declared timeout still produces `recover/bounded-hang`. Without a recorded message, the Recovery assessment is `undetermined`.

### Fixed
- `recover/names-tool` accepted the failing tool's own name as the recovery step.
- Inline commands such as `` `npx pkg login` `` were read as a call to the `login` tool.
- `.env` and `Set TOKEN` instructions were not recognized as config steps.
- Recovery preserves URL reachability diagnostics, enforces required result paths, and reads per-tool annotations even when tool names match hint keys.

## [1.0.4] — 2026-11-06

### Added
- `catalog` lints the resources and prompts it listed. An empty or repeated resource URI, an empty resource name, an empty or repeated prompt name, and an empty or repeated prompt argument name are errors. A repeated resource display name, and a missing description, are warnings. `explain` documents each rule. The fix class is `manual`. The command still does not call a tool. A lint error exits 1. Warnings do not.

npm `1.0.3` is the previous registry release. Git tag `v1.0.3` stays commit `4601e11`. npm `1.0.1` and npm `1.0.2` were not published.

## [1.0.3] — 2026-11-06

### Changed
- Terminal `check` output prints an error index when more than one tool has an error, then errors before warnings. Two or more Cursor missing-title warnings on one tool collapse into a single line. The result names the next `explain` command, and a safe fix also prints `fix --dry-run`.
- The proof page check bench uses that same order, collapse, and next step.
- `explain` reports the fix class: `safe`, `review`, `manual`, or `none`. `safe` is what `fix` writes. A review fix is listed and not written.
- `compat` says "1 tool has" when one tool fails a client.
- `check --help` names all eight clients.

npm `1.0.1` and npm `1.0.2` were not published. Registry `latest` was `1.0.0` before this release. Git tag `v1.0.2` stays commit `95bc1b2`. Git tag `v1.0.1` stays commit `8369a23`.

## [1.0.2] — 2026-11-03

### Fixed
- A timeout is `recover/bounded-hang` even when the measured duration is a millisecond under the hang budget. The timer can fire early, so that sample was only `recover/names-retry`.

npm `1.0.1` was not published. The package that follows `1.0.0` is `1.0.2`. Git tag `v1.0.1` stays the compatibility release.

## [1.0.1] — 2026-11-03

### Added
- `report` fills the compatibility section from the lint it already ran. Each cell is `measured` or `not_observed`. An empty tool list, and a report built without diagnostics, stay `not_run`. A saved 1.0.0 report that left the section `not_run` still parses. Recovery and preflight stay `not_run`.

### Changed
- The GitHub Action `fail_on` values `warning` and `info` fail the job from the diagnostic list. `check` still exits 1 only for schema errors.
- The npm description names eight clients: Claude, Cursor, Gemini, VS Code, Windsurf, Cline, OpenAI, and Continue.
- The GitHub Action `version` input defaults to `1`, so tag `v1.0.1` installs `mcp-lint@1`. Tag `v1.0.0` still installs `mcp-lint@latest`.
- The action input text and the README quick start name `tools.json`, `tools.yaml`, `tools.yml`, `mcp-tools.json`, `mcp-tools.yaml`, and `mcp-tools.yml`.
- `server.json` description names eight clients and stays within 100 characters.

## [1.0.0] — 2026-11-01

### Added
- `mcp-lint catalog --server stdio|sse|http` lists `resources/list` and `prompts/list`. `--timeout`, `--max-items`, and `--max-bytes` bound the call. A missing method is `unsupported`. Any other failure exits 1. Usage errors exit 2. The command does not call a tool.
- `recover` marks each sample `transient` (`rate_limit`, `timeout`) or `permanent`.
- `report --baseline <path>` exits 1 when the stable audit JSON differs. `--update-baseline <path>` writes that snapshot. The snapshot pins `generatedAt` and keeps `tool.version`. CI checks `tests/fixtures/valid/minimal-tool.json` against `tests/fixtures/audit/minimal-tool.baseline.json`.

### Changed
- Breaking: `mcp-lint recover --server stdio` lists tools and does not call them. Calling a tool now requires both `--sandbox` and `--invoke`. Tools with no required arguments are still skipped when invoking.
- The repository version is 1.0.0.

Windsurf and Cline config files are still not scanned. Zed and OpenCode are still not claimed. The VS Code extension and the Docker image stay unpublished.

## [0.9.0] — 2026-11-01

### Added
- `check --installed` reads `projects.<path>.mcpServers` inside `~/.claude.json`. A disabled entry is skipped. The same server name in two projects stays two servers.
- Quality score `quality-v2` adds points for a description, an input schema, an output schema, and a clean lint. Missing fields add nothing. `--score` prints coverage and confidence. An empty tool list stays unmeasured.
- Fixes are `safe`, `review`, or `manual`. `mcp-lint fix` writes only `safe` fixes. Removing `required: false` and `contentEncoding` are safe. The other rewrites stay review. Titles stay manual.
- Bare `mcp-lint` and `mcp-lint <directory>` also look one directory down for a tools file. `node_modules` and dot directories are skipped.
- `mcp-lint compat` marks each cell `measured` or `not_observed`. A check mark is not proof that a client accepts the schema.
- Preflight denies an unknown `tool_type` instead of scoring it.
- The GitHub Action annotates findings and can upload SARIF when `sarif` is `true` and the installed CLI has `report`.
- Schema rules now walk `outputSchema` the same way as `inputSchema`. A missing output schema is not an error. `tools/list` keeps `outputSchema`.
- `tool-name/duplicate` flags a name repeated in one tools list. `tool-name/server-collision` flags the same name on two installed servers (`check --installed` and `--from`).
- `mcp-lint report <file>` writes `MCPAuditReport` as terminal, JSON, Markdown, SARIF 2.1.0, or offline HTML. HTML escapes text and includes no script. `check --format json` is still the diagnostic array.
- Versioned `MCPAuditReport` (`schemaVersion` 1) via `mcp-lint/audit`. Sections that did not run are `not_run`, not a pass. An empty tool list does not receive the v1 quality score of 100.
- Local token estimate `chars / 4`, labeled approximate, with warn and over thresholds, per-tool rank, repeated-description detection, and a budget diff.
- `PRODUCT.md`, `ROADMAP.md`, `ARCHITECTURE.md`, and `RELEASE.md`.

### Changed
- The repository version is 0.9.0. npm `latest` is 0.9.0.
- The proof page runs the recovery scorer, the schema linter, and preflight in the browser.

The CLI JSON shape, commands, and MCP tool names are unchanged.

## [0.8.0] — 2026-10-31

### Added
- **`npx mcp-lint`** with no arguments lints `tools.json`, `tools.yaml`, `tools.yml`, or `mcp-tools.json` in the current directory. `check <directory>` does the same inside that directory.
- The GitHub Action finds that file when `input` is omitted.

### Fixed
- `mcp-lint init` enables all eight clients. The generated config no longer points at a missing schema URL.

## [0.7.0] — 2026-10-29

### Added
- **`tool-name/client-safe`** — errors when a tool name is outside `^[A-Za-z0-9_-]{1,64}$`, and warns when it starts with a digit.
- **`mcp-lint check --installed`** and **`--from <mcp.json>`** — lint the stdio servers declared in local Cursor, Claude, and VS Code configs. Remote URLs stay untouched unless `--remote` is set.
- **`mcp-lint snapshot`** — write a stable `tools/list` JSON file from a live server, then gate it with `diff`.
- Sample file `examples/names/unsafe.json`.

### Changed
- Live `tools/list` loads keep `title` and `annotations`.
- `--server http` talks to a streamable HTTP MCP endpoint.
- GitHub Action documentation and `examples/github-action.yml` now reference `v0.7.0`.

## [0.6.2] — 2026-10-29

### Changed
- The public proof page now includes the command sheet and the eight-client list.
- Canonical site is https://mcp-lint-alpha.vercel.app/.
- GitHub Action documentation and `examples/github-action.yml` now reference `v0.6.2`.

## [0.6.1] — 2026-10-29

### Added
- Public proof page at https://robert19001-cmyk.github.io/mcp-lint/. The bench uses the same recovery scorer as the CLI.

### Changed
- Package homepage points at the proof page.
- GitHub Action documentation and `examples/github-action.yml` now reference `v0.6.1`.

## [0.6.0] — 2026-10-29

### Added
- **`mcp-lint recover <file>`** — scores recorded MCP tool failures for whether an agent that can only call tools can recover.
- **`mcp-lint recover --server stdio -- <command>`** — calls each tool that requires arguments with an empty payload, cuts off hangs, and scores the error text.
- Rules: `recover/names-tool`, `recover/names-retry`, `recover/agent-reachable`, `recover/not-silent`, `recover/bounded-hang`.
- SDK export `mcp-lint/recover` and MCP tool `mcp_lint_score_recovery`.
- Sample file `examples/recover/bad-credential.json`.
- **`agent/no-unreachable-instruction`** — warns when tool text sends an agent to a terminal, a config file, or a web page.
- **`annotations/destructive-unmarked`** — warns when a delete, send, payment, or deploy tool has no `destructiveHint`, and errors when the hint is explicitly false.
- **`annotations/readonly-conflict`** — errors when `readOnlyHint` is set on a destructive tool name.
- GitHub Action input `recover` runs `mcp-lint recover` on a failure file and fails the job on errors.
- Proof-sheet site in `site/`. Run `npm run site`. The built page is not part of the npm package.

### Changed
- GitHub Action documentation and `examples/github-action.yml` now reference `v0.6.0`.

## [0.5.3] — 2026-05-03

### Added
- Added official MCP Registry metadata through `mcpName` and `server.json`.
- Added npm repository, bugs, and homepage metadata.
- Added the MCP Registry OCI ownership label to the Docker image.

### Changed
- GitHub Action documentation now references `v0.5.3`.

## [0.5.2] — 2026-05-03

### Added
- Added `cursor/no-missing-title` to flag MCP tools and top-level parameters that are missing human-readable titles for Cursor's tool picker.
- Added the Glama MCP server badge to the README.

### Changed
- GitHub Action documentation now references `v0.5.2`.

## [0.5.1] — 2026-05-03

### Fixed
- Fixed npm `.bin` execution for `mcp-lint-server` when launched through the package manager symlink.
- Updated MCP client config docs to use `npm exec --package mcp-lint@latest -- mcp-lint-server`.

## [0.5.0] — 2026-05-03

### Added
- Public SDK subpath exports for `mcp-lint/loaders` and `mcp-lint/fixer`, matching the documented programmatic API examples.
- Stdio MCP server entry point via `mcp-lint-server` with tools for schema linting, fixes, rule explanations, and runtime preflight decisions.
- Dockerfile, `.dockerignore`, and `glama.json` for MCP registry scanning and Glama listing preparation.

### Changed
- GitHub Action documentation now references `v0.5.1`.
- Refreshed the lockfile to clear current npm audit advisories.

## [0.4.0] — 2026-04-19

### Added
- **`mcp-lint preflight <action.json>`** — runtime decision firewall for agent tool calls; evaluates a proposed action and returns allow/deny/require_approval/allow_with_rewrite
- **Deterministic risk scoring** — rule-based 0.0–1.0 score from tool type, destructive patterns, sensitive targets, mass operations, prod environment, cost
- **Reversibility classifier** — reversible / partially_reversible / irreversible
- **Policy engine** — YAML rules with matchers (tool_type, tool_name, action_matches, target_matches, domain allowlist, min_risk, max_cost_usd), effects (allow, deny, require_approval, allow_with_rewrite), optional rewrite target
- **Safe rewrite engine** — policies can transform risky actions into safer alternatives (e.g. `rm -rf` → `move_to_trash`)
- **SDK subpath export** — `import { preflight } from 'mcp-lint/preflight'` for embedding in MCP servers, agent runtimes, or custom tool wrappers
- **Sample policies** in `examples/policies/`: default, strict, permissive-dev
- **Sample actions** in `examples/actions/`
- Exit codes: 0 allow/rewrite, 1 require_approval, 2 deny/error

### Changed
- Package now exposes three entry points: `mcp-lint`, `mcp-lint/preflight`, `mcp-lint/rules`

---

## [0.3.0] — 2026-04-19

### Added
- **`mcp-lint diff <before> <after>`** — compare lint results between two schema versions, exits 1 if new errors introduced
- **`--watch` flag** on `check` command — re-lints on file change with 100ms debounce
- **`--score` flag** on `check` command — shows quality score (0–100) per tool with A-F grades
- **`compat --client <id>`** — filter compatibility matrix to a single client column
- **Demo fixture** (`demo/tools.json`) — realistic example schema for testing and GIF recording

---

## [0.2.0] — 2026-04-19

### Added
- **4 new clients:** Windsurf, Cline, OpenAI Agents SDK, Continue.dev
- **`mcp-lint compat`** — compatibility matrix command (terminal, JSON, Markdown output)
- **`mcp-lint explain <rule-id>`** — rule documentation with examples
- **Config presets:** `"extends": "strict"` and `"extends": "recommended"` in `.mcplintrc.json`
- New rules:
  - `windsurf/no-union-types` — anyOf with >2 variants not supported
  - `cline/description-max-length` — descriptions truncated at 200 chars
  - `openai/no-additional-properties` — strict mode requires additionalProperties: false
  - `openai/strict-types` — only string/number/boolean/object/array/null allowed
  - `continue/no-default-values` — Continue.dev ignores default field values
