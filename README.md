# mcp-lint

[![npm version](https://img.shields.io/npm/v/mcp-lint?color=crimson)](https://www.npmjs.com/package/mcp-lint)
[![npm downloads](https://img.shields.io/npm/dm/mcp-lint)](https://www.npmjs.com/package/mcp-lint)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js ≥20](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)
[![MCP server ready](https://img.shields.io/badge/MCP-server_ready-6f42c1)](#mcp-server)
[![robert19001-cmyk/mcp-lint MCP server](https://glama.ai/mcp/servers/robert19001-cmyk/mcp-lint/badges/score.svg)](https://glama.ai/mcp/servers/robert19001-cmyk/mcp-lint)

**Lint MCP server tool schemas, then check whether an agent can recover when a tool fails.**

Proof page, with a live bench: [mcp-lint-alpha.vercel.app](https://mcp-lint-alpha.vercel.app/)

**Development preview** · [Can your agent safely retry?](examples/outcome/orders/RESILIENCE.md) Compare two contracts under lost replies and inspect a recovery plan. Requires this branch build.

MCP servers expose tool schemas consumed by **Claude**, **Cursor**, **Gemini**, **VS Code Copilot**, **Windsurf**, **Cline**, **OpenAI Agents SDK**, and **Continue.dev**. Each client has different JSON Schema support and quirks — a schema that works in Claude may silently break in Cursor or OpenAI. `mcp-lint` catches these issues before your users do.

See [the changelog](CHANGELOG.md) for release-specific features and [the release guide](RELEASE.md) for distribution details.

```
$ npx mcp-lint check tools.json

search-tool
  ✖ Schema node at "inputSchema.properties.query" has `required: false` which is not valid JSON Schema.
    inputSchema.properties.query  [no-required-false]
  ⚠ Parameter "limit" in tool "search-tool" is missing a description.
    inputSchema.properties.limit  [description-exists]

1 error, 1 warning
Next: mcp-lint explain no-required-false
      mcp-lint fix tools.json --dry-run
```

---

<!-- mcp-lint-release:start -->

**MCP-Lint 1.5.0** · `npx mcp-lint@1.5.0`

- **Schema validation** — Check tool inputs and outputs for unsupported or invalid schema constructs.
- **Client compatibility** — Scan with client-specific rule profiles and inspect the rule behind each finding.
- **Recovery analysis** — Score saved error replies for missing next steps, unreachable tools, and timeout signals.
- **Safe fixes** — Preview edits with fix --dry-run. Only rules marked safe are applied by the fixer.
- **Regression checks** — Compare findings across saved snapshots and flag newly introduced errors.
- **CI/CD integration** — Run the CLI or GitHub Action on a committed tool definition and use its exit status.
- **Local reporting** — Export an audit report in JSON, Markdown, HTML, SARIF, or terminal format.
- **Recovery assessments** — Inspect the evidence, retry safety, and suggested next step for a recorded tool failure.
- **Recorded response validation** — Check saved tool call results against declared output schemas.
- **Finite-state recovery models** — Analyze a supplied model of actions and observations with the optional mcp-lint/outcome SDK. Inspect a recovery strategy, a counterexample or a bounded capability search.
- **Observed outcome traces** — Replay supplied actions and observations from the CLI, MCP server or SDK to see which states remain possible and whether they establish the goal.
- **Recovery proof verification** — Check a stored strategy or counterexample against the available actions and observations in a finite model.
- **Recovery plans from recorded traces** — Plan from the states consistent with recorded observations. Verify a saved strategy or counterexample against the supplied model and trace.
- **Quality badges** — Render shields-style SVG or Markdown badges from the quality score of saved snapshots.
- **Server scoreboard** — Rank snapshot files by tools, errors, warnings and quality score in terminal, Markdown or JSON output.

See [the rule catalog](https://mcp-lint-alpha.vercel.app/rules/) and [the changelog](CHANGELOG.md).

<!-- mcp-lint-release:end -->

## Installation

```bash
# In a repo that already has tools.json
npx mcp-lint

# Or point at a file
npx mcp-lint check tools.json

# Global
npm install -g mcp-lint

# Per-project dev dependency
npm install --save-dev mcp-lint
```

---

## Quick Start

```bash
# Look in this directory, and one level down, for tools.json, tools.yaml,
# tools.yml, mcp-tools.json, mcp-tools.yaml, or mcp-tools.yml
npx mcp-lint

# Check a JSON or YAML file
mcp-lint check tools.json

# See compatibility across all clients at a glance
mcp-lint compat tools.json

# Learn what a rule does
mcp-lint explain openai/no-additional-properties

# Auto-fix what can be fixed
mcp-lint fix tools.json --in-place

# Generate a config file
mcp-lint init

# Run as an MCP server
mcp-lint-server

# Score whether a tool failure tells the agent which tool to call next
mcp-lint recover examples/recover/bad-credential.json

# Lint the stdio servers already configured for Cursor, Claude, and VS Code
mcp-lint check --installed

# Save a live tool list, then fail CI when a later snapshot gets worse
mcp-lint snapshot -o tools.json --server stdio -- node server.js
mcp-lint diff tools.json tools.next.json
```

---

## `mcp-lint compat` — Compatibility Matrix

See exactly which tools work with which clients:

```
$ mcp-lint compat tools.json

                    claude    cursor    gemini    vscode    windsurf  cline     openai    continue
search-tool         ✓         ✗         ✓         ✓         ✓         ✓         ✓         ✓
file-reader         ✓         ✓         ✗         ✓         ✓         ✓         ✓         ✗
database-query      ✓         ✓         ✓         ✓         ✓         ✓         ✗         ✓

2 tools have compatibility issues. Run `mcp-lint check` for details.
```

```bash
mcp-lint compat tools.json --format markdown         # for PRs and GitHub Step Summary
mcp-lint compat tools.json --format json             # machine-readable
mcp-lint compat tools.json --client openai           # single client column
mcp-lint compat --server stdio -- node server.js
```

---

## `mcp-lint explain` — Rule Documentation

```
$ mcp-lint explain openai/no-additional-properties

Rule: openai/no-additional-properties
Severity:  error
Clients:   openai
Fix:       review
mcp-lint fix lists this and does not write it.

Description
OpenAI Agents SDK strict mode requires `additionalProperties: false` on the root inputSchema.

Why
OpenAI's strict function calling mode rejects schemas that don't explicitly set
`additionalProperties: false` at the root level.

Bad example
{
  "type": "object",
  "properties": { "q": { "type": "string" } }
}

Good example
{
  "type": "object",
  "properties": { "q": { "type": "string" } },
  "additionalProperties": false
}

Change
Add `"additionalProperties": false` to the root inputSchema.
```

---

## CLI Reference

### `mcp-lint check [input]`

```bash
mcp-lint check tools.json

# Output formats
mcp-lint check tools.json --format terminal   # default, colored output
mcp-lint check tools.json --format json       # machine-readable (CI/CD)
mcp-lint check tools.json --format markdown   # for PRs and GitHub summaries

# Filters
mcp-lint check tools.json --clients claude,cursor,openai   # only these clients' rules
mcp-lint check tools.json --severity error                 # errors only
mcp-lint check tools.json --quiet                          # same as --severity error
mcp-lint check tools.json --ignore "debug-tool,internal-tool"

# Config
mcp-lint check tools.json --config path/to/.mcplintrc.json
mcp-lint check tools.json --no-color

# Quality score (0–100 per tool with A-F grades)
mcp-lint check tools.json --score

# Watch mode (re-lints on file change)
mcp-lint check tools.json --watch

# Live servers
mcp-lint check --server stdio -- node my-server.js
mcp-lint check --server stdio -- python my_server.py arg1 arg2
mcp-lint check --server sse --url http://localhost:3000/sse
```

**Exit codes:**

| Code | Meaning |
|------|---------|
| `0` | No schema errors. Warnings do not fail the command. |
| `1` | One or more schema errors, or the command could not read its input. |
| `2` | `--watch` was used without a file. |

### `mcp-lint report <file>`

Writes the versioned audit report for one tools file. `check --format json` still prints the diagnostic array. `report --format json` prints `MCPAuditReport`.

```bash
mcp-lint report tools.json
mcp-lint report tools.json --format sarif --output results.sarif
mcp-lint report tools.json --format html --output report.html
mcp-lint report tools.json --format markdown
```

Formats are `terminal`, `json`, `markdown`, `sarif`, and `html`. The HTML file has inline CSS and no script. Token totals are a local `chars / 4` estimate. The compatibility section is filled from that same lint. A cell is `measured` or `not_observed`. An empty tool list leaves the section not run. Recovery, preflight, and live inspection stay marked as not run. When the run has no schema errors, the report says: "No schema errors in this run. Recovery, preflight, and live inspection were not measured."

```bash
mcp-lint report tools.json --baseline audit.baseline.json
mcp-lint report tools.json --update-baseline audit.baseline.json
```

`--baseline` exits 1 when the stable snapshot differs. The snapshot pins `generatedAt` and keeps `tool.version`. Pass either `--baseline` or `--update-baseline`, not both. Exit `1` when the report contains an error, or when the file cannot be read.

### `mcp-lint catalog`

Lists resources and prompts from one live server, then lints that list. It does not read installed configs and it does not call a tool. An empty or repeated URI, an empty resource name, an empty or repeated prompt name, and an empty or repeated argument name are errors and exit 1. A repeated resource display name, and a missing description, are warnings and do not. `explain` prints the rule. The fix class is `manual`: the command does not rewrite the server.

```bash
mcp-lint catalog --server stdio -- node server.js
mcp-lint catalog --server http --url https://example.com/mcp --format json
```

`--server` is `stdio`, `sse`, or `http`. Remote transports need `--url`. `--timeout`, `--max-items`, and `--max-bytes` bound each list. A method the server does not implement is `unsupported` and exits 0. Any other list failure exits 1. A lint error also exits 1. Usage errors exit 2. `--format` is `terminal` or `json`. JSON adds a `findings` array to the list. The array is empty when the list is clean.

---

### `mcp-lint diff <before> <after>`

Compare lint results between two versions of your schema — useful in CI to catch regressions.

```bash
mcp-lint diff tools-v1.json tools-v2.json
mcp-lint diff tools-v1.json tools-v2.json --format markdown >> $GITHUB_STEP_SUMMARY
mcp-lint diff tools-v1.json tools-v2.json --format json
```

**Exit codes:** `0` = no new errors introduced, `1` = new errors found, `2` = error

---

### `mcp-lint check --installed`

Reads the MCP configs already on this machine and lints each local stdio server. Nothing is uploaded. Remote URLs are skipped unless you pass `--remote`.

```bash
mcp-lint check --installed
mcp-lint check --from .cursor/mcp.json
mcp-lint check --from .mcp.json --timeout 10000 --strict
```

Looked-up files:

| Client | Path |
|--------|------|
| Cursor | `~/.cursor/mcp.json` and `./.cursor/mcp.json` |
| Claude Desktop | `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) |
| Claude Code | `~/.claude.json`, `~/.claude/settings.json`, and `./.mcp.json`. `~/.claude.json` also contributes each `projects.<path>.mcpServers` entry. |
| VS Code | `~/Library/Application Support/Code/User/mcp.json` and `./.vscode/mcp.json` |

`--strict` also exits 1 when a configured server fails to start. Without it, a start failure is printed and the exit code follows the schema errors. If two started servers expose the same tool name, both reports include `tool-name/server-collision`.

---

### `mcp-lint snapshot`

Writes the live `tools/list` as a stable JSON file. Commit that file and compare it with `diff` when the server changes. `diff` exits 1 when the new file introduces an error the old file did not have.

```bash
mcp-lint snapshot -o tools.json --server stdio -- node server.js
mcp-lint snapshot -o tools.json --server http --url http://127.0.0.1:3000/mcp
mcp-lint diff tools.json tools.next.json
```

---

### `mcp-lint fix [input]`

Writes fixes marked `safe`. `review` and `manual` fixes are printed by `--dry-run` and left in the file. mcp-lint does not invent titles, descriptions, or hints.

```bash
mcp-lint fix tools.json                            # fixed output to stdout
mcp-lint fix tools.json --output fixed-tools.json  # write to file
mcp-lint fix tools.json --in-place                 # overwrite original
mcp-lint fix tools.json --dry-run                  # show what would be fixed
mcp-lint fix tools.json --rules no-required-false,no-empty-enum  # specific rules only
```

---

### `mcp-lint init`

Creates a default `.mcplintrc.json` in the current directory.

```bash
mcp-lint init          # fails if file already exists
mcp-lint init --force  # overwrite existing
```

---

## Rules

### Universal (all clients)

| Rule | Severity | Fixable | Description |
|------|----------|---------|-------------|
| `no-required-false` | 🔴 error | ✅ | `required: false` on properties is not valid JSON Schema |
| `no-content-encoding` | 🔴 error | ✅ | `contentEncoding` is not supported by MCP clients |
| `no-empty-enum` | 🔴 error | ✅ | Empty `enum: []` makes a parameter impossible to satisfy |
| `no-recursive-refs` | 🔴 error | ❌ | Circular `$ref` causes crashes in most clients |
| `valid-json-schema-subset` | 🔴 error | ❌ | Unsupported keywords: `oneOf`, `anyOf`, `allOf`, `if/then/else`, `not`, `patternProperties`… |
| `description-exists` | 🟡 warning | ❌ | Tools and parameters should have descriptions |
| `max-depth` | 🟡 warning | ❌ | Schema nesting deeper than 5 levels hurts LLM comprehension |
| `no-unsupported-formats` | 🟡 warning | ✅ | Obscure `format` values (`iri`, `json-pointer`, `regex`…) not widely supported |

### Tool names

| Rule | Severity | Fixable | Description |
|------|----------|---------|-------------|
| `tool-name/client-safe` | 🔴 error, 🟡 warning | ❌ | Names must match `^[A-Za-z0-9_-]{1,64}$`. A leading digit is a warning because Gemini rejects it. |
| `tool-name/duplicate` | 🔴 error | ❌ | The same name appears twice in one tools list. |
| `tool-name/server-collision` | 🔴 error | ❌ | The same name is exposed by two servers during `check --installed` or `--from`. |

OpenAI and Azure use that pattern. A space, slash, or dot makes the tool disappear. See `examples/names/unsafe.json`.

### Claude-specific

| Rule | Severity | Fixable | Description |
|------|----------|---------|-------------|
| `claude/no-type-array` | 🟡 warning | ✅ | `"type": ["string", "null"]` array syntax may not work correctly in Claude |

### Cursor-specific

| Rule | Severity | Fixable | Description |
|------|----------|---------|-------------|
| `cursor/no-default-without-type` | 🔴 error | ✅ | Cursor requires explicit `type` when a `default` value is present |
| `cursor/no-missing-title` | 🟡 warning | ❌ | Cursor displays tool and parameter titles in the tool picker |

### Gemini-specific

| Rule | Severity | Fixable | Description |
|------|----------|---------|-------------|
| `gemini/no-optional-without-default` | 🟡 warning | ❌ | Gemini handles optional params better when `default` is explicit |
| `gemini/no-nested-objects` | 🟡 warning | ❌ | Gemini has limited support for object properties nested more than 2 levels |

### VS Code Copilot-specific

| Rule | Severity | Fixable | Description |
|------|----------|---------|-------------|
| `vscode/max-params` | 🟡 warning | ❌ | VS Code Copilot performance degrades with more than 15 parameters |

### Windsurf-specific

| Rule | Severity | Fixable | Description |
|------|----------|---------|-------------|
| `windsurf/no-union-types` | 🟡 warning | ❌ | `anyOf` with more than 2 variants not supported |

### Cline-specific

| Rule | Severity | Fixable | Description |
|------|----------|---------|-------------|
| `cline/description-max-length` | 🟡 warning | ✅ | Descriptions over 200 characters are truncated by Cline |

### OpenAI Agents SDK-specific

| Rule | Severity | Fixable | Description |
|------|----------|---------|-------------|
| `openai/no-additional-properties` | 🔴 error | ✅ | Strict mode requires `additionalProperties: false` on root inputSchema |
| `openai/strict-types` | 🔴 error | ❌ | Only `string`, `number`, `boolean`, `object`, `array`, `null` allowed |

### Continue.dev-specific

| Rule | Severity | Fixable | Description |
|------|----------|---------|-------------|
| `continue/no-default-values` | 🟡 warning | ❌ | Continue.dev ignores `default` fields — document defaults in descriptions instead |

---

## Configuration

`mcp-lint` auto-discovers `.mcplintrc.json` starting from the current directory up to your home folder. Override with `--config`.

```json
{
  "rules": {
    "no-required-false": "error",
    "description-exists": "warning",
    "max-depth": "off",
    "claude/no-type-array": "error"
  },
  "clients": ["claude", "cursor", "gemini", "vscode", "windsurf", "cline", "openai", "continue"],
  "ignore": ["internal-debug-tool"],
  "maxDepth": 5
}
```

### Presets

Use `"extends"` to start from a built-in preset:

```json
{ "extends": "recommended" }
```

```json
{
  "extends": "strict",
  "rules": {
    "description-exists": "warning"
  }
}
```

| Preset | Description |
|--------|-------------|
| `recommended` | All 8 clients enabled, default severities |
| `strict` | All rules set to `error`, `maxDepth: 3` |

Rule severities: `"error"` | `"warning"` | `"info"` | `"off"`

---

## CI/CD — GitHub Actions

### Complete quality workflow (v1.5.0)

For a copy-ready, read-only workflow that validates schemas, compares lint findings with an approved snapshot, and generates a quality SVG, see the [GitHub Actions quality example](examples/github-actions/README.md).

It includes a pinned npm lockfile, a non-empty snapshot guard, positive and negative fixtures, a reproducible smoke test, the [workflow template](examples/github-actions/.github/workflows/mcp-lint.yml), and README badge instructions. The workflow uploads JSON diagnostics and the SVG as an Actions artifact; it does not push commits or require write permissions.

```bash
npx --yes mcp-lint@1.5.0 check mcp/tools.json
npx --yes mcp-lint@1.5.0 diff mcp/tools.baseline.json mcp/tools.json --format json
npx --yes mcp-lint@1.5.0 badge mcp/tools.json --format svg --out mcp-lint.svg
```

The example treats schema errors as blocking, reports warnings without failing, and guards against empty snapshots. The grade measures the saved schemas, not whether a real MCP client accepts them. The diagnostic diff is not a full API compatibility checker. For a stable README score badge, copy the SVG into the repository during a reviewed change; GitHub's separate native workflow badge updates automatically.


### Using the official Action

```yaml
name: MCP Schema Lint
on: [push, pull_request]

jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: robert19001-cmyk/mcp-lint@v1.0.4
        # Tag v1.0.4 installs mcp-lint@1 unless version is set.
        # Tag v1.0.3, tag v1.0.2, and tag v1.0.1 do the same.
        # Tag v1.0.0 still installs npm latest.
        with:
          input: tools.json
          severity: warning
          score: 'true'
          fail_on: error
```

**Action inputs:**

| Input | Default | Description |
|-------|---------|-------------|
| `input` | first matching file | `tools.json`, `tools.yaml`, `tools.yml`, `mcp-tools.json`, `mcp-tools.yaml`, or `mcp-tools.yml` in the repo root, then one directory down |
| `format` | `terminal` | `terminal\|json\|markdown` |
| `severity` | `info` | Minimum severity to report |
| `clients` | all | Comma-separated client filter |
| `fail_on` | `error` | Fail the job at this severity or above. `warning` and `info` read the full diagnostic list. The CLI itself exits 1 only for schema errors. |
| `score` | `false` | Show quality score |
| `recover` | empty | Path to a recovery JSON file. The job fails when recover exits non-zero |
| `sarif` | `false` | Upload SARIF when this `mcp-lint` release includes `report`. The workflow needs `security-events: write`. |
| `version` | `1` | npm dist-tag or version. `1` installs `mcp-lint@1`. Tag `v1.0.0` ignores this input and installs `latest`. |

The action in this repository writes a `::error`, `::warning`, or `::notice` annotation from `check --format json`. With an empty `input` it also looks one directory down, skipping `node_modules` and dot directories. `sarif: true` uploads SARIF when the installed CLI has `report`. Tag `v1.0.4` installs `mcp-lint@1` unless `version` is set. Tag `v1.0.3`, tag `v1.0.2`, and tag `v1.0.1` do the same. Tag `v1.0.0` still installs npm `latest`. The workflow needs `security-events: write`.

### Manual workflow

```yaml
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }

      # Fail the build on errors
      - run: npx mcp-lint check ./src/tools.json

      # Post compatibility matrix to PR summary
      - run: npx mcp-lint compat ./src/tools.json --format markdown >> $GITHUB_STEP_SUMMARY
        if: always()

      # Diff against previous version
      - run: npx mcp-lint diff tools-before.json tools-after.json --format markdown >> $GITHUB_STEP_SUMMARY
        if: always()
```

---

## Plugin API

Share and reuse rule sets via npm packages.

### Using a plugin

```bash
npm install mcp-lint-config-nextjs
```

```json
{
  "plugins": ["mcp-lint-config-nextjs"],
  "extends": "recommended"
}
```

### Writing a plugin

A plugin is an npm package that exports a `rules` array of `Rule` objects:

```typescript
// mcp-lint-config-myserver/index.ts
import type { Rule } from 'mcp-lint';

const myRule: Rule = {
  id: 'myserver/no-large-params',
  severity: 'warning',
  description: 'My server limits param count to 10',
  clients: ['claude', 'cursor'],
  check(tool) {
    const count = Object.keys(tool.inputSchema.properties ?? {}).length;
    if (count > 10) return [{
      toolName: tool.name,
      ruleId: 'myserver/no-large-params',
      severity: 'warning',
      message: `Too many params (${count})`,
      path: 'inputSchema.properties',
    }];
    return [];
  },
};

export const rules = [myRule];
```

---

## Programmatic API

```typescript
import { LintEngine } from 'mcp-lint';
import { allRules } from 'mcp-lint/rules';
import { loadFile } from 'mcp-lint/loaders';
import { applyFixes } from 'mcp-lint/fixer';

// Check
const tools = await loadFile('tools.json');
const engine = new LintEngine(allRules, {
  clients: ['claude', 'cursor', 'openai'],
  ignore: ['debug-tool'],
});
const diagnostics = engine.lint(tools);

// Fix
const fixed = applyFixes(tools, diagnostics);
```

### Can an agent still finish an order after a timeout? (unreleased)

[Try MCP-Lint Studio](https://mcp-lint.robert19001-cmyk.workers.dev/) in your browser. Local analysis is free. The public preview has no checkout or hosted history. Use `outcome gate` for one offline release check, `outcome learn` to draft a model from independently labeled MCP calls and `outcome holdout` to detect unexpected transitions or incomplete coverage on separate data. [Recording format and limitations](examples/outcome/orders/README.md#derive-a-draft-from-real-exchanges-experimental).

A server can make a status field optional and leave an agent unable to tell whether retrying would create a duplicate. Compare two tool lists against the same recovery scenario, or find the individual fields and pairs whose loss would break every safe strategy.

```bash
# From the repository root after npm ci and npm run build
orders=examples/outcome/orders
node dist/index.js outcome audit "$orders/scenario.json" "$orders/redundant.json" --fail-on single --summary
# Deliberate regression, exits 2 and identifies order_status.committed
node dist/index.js outcome diff "$orders/scenario.json" "$orders/before.json" "$orders/after.json" --summary
```

The check runs offline. Its conclusions depend on the states, possible effects and observations you provide. See the [order example and CI guide](examples/outcome/orders/README.md) for a pending write that defeats both status fields, report verification and search limits.

### Finite-state recovery models

Use the optional `mcp-lint/outcome` entry point to check a hypothetical operation with explicit string state IDs, JSON observations and a single goal. Each edge declares one possible outcome of an action. Actions with the same capability can still represent different decisions.

```typescript
import { recoveryGraph, minimalCapabilityChanges, type OutcomeAction } from 'mcp-lint/outcome';

const actions: OutcomeAction[] = [
  { capability: 'check', edges: [
    { from: 'draft', to: 'draft', observation: { saved: false } },
    { from: 'saved', to: 'saved', observation: { saved: true } },
  ] },
  { capability: 'restore', edges: [
    { from: 'saved', to: 'draft', observation: 'restored' },
  ] },
];
const possible = ['draft', 'saved'];
const result = recoveryGraph(possible, 'draft', actions, ['check', 'restore']);
if (result.guaranteed) {
  console.log(result.worstCaseSteps); // 2: inspect, then restore only when saved
}
const changes = minimalCapabilityChanges(possible, 'draft', actions, ['restore']);
console.log(changes.solutions); // [['check']]
```

A guarantee requires a finite strategy reaching the goal for every declared outcome from every possible initial state. Start at `strategy.entry`, select the catalogue action by `actionIndex`, then follow the branch matching the observed JSON value to its `next` step. Object member order is immaterial and array order is significant. A terminal step has a null action index. Ties follow catalogue order.

Use `assessOutcomeTrace` to check what a sequence of observed replies establishes about the final state. In the model above, an inspection that reports a saved record rules out the draft state. The subsequent restore confirms the goal.

```typescript
import { assessOutcomeTrace } from 'mcp-lint/outcome';

const trace = [
  { actionIndex: 0, observation: { saved: true } },
  { actionIndex: 1, observation: 'restored' },
];
const assessment = assessOutcomeTrace(possible, 'draft', actions, ['check', 'restore'], trace);
// { status: 'goal-confirmed', possibleStates: ['draft'] }
```

`goal-excluded` means every remaining state is outside the goal. `undetermined` means both the goal and another state fit the observations. An empty trace assesses the initial states. Each action must be enabled and applicable in every state still possible. The first step that does not fit the model returns `inconsistent-trace`, its zero-based `stepIndex`, the reason, and the states from the last consistent prefix. The assessment reads the supplied trace locally.

Run the same trace assessment from a JSON file without writing a script.

```bash
mcp-lint outcome trace examples/outcome/save-after-ack.json
```

The example shows a saved record confirmed by a read of the same ID. Removing the read from the trace leaves both `draft` and `saved` possible. Each event uses a zero-based catalogue action index and the exact JSON observation. The command prints the SDK result as JSON and returns exit code 0 for an assessment, including `inconsistent-trace`. An unreadable or malformed file returns exit code 1. In CI, add `--require-goal` to return exit code 2 for an excluded, undetermined, or inconsistent trace while keeping the JSON result. The MCP tool advertises both result shapes in its output schema. The command evaluates the supplied model and performs no tool calls.

To ask what recovery remains possible after the recorded actions, use `planOutcomeTrace` from the SDK or run:

```bash
mcp-lint outcome plan examples/outcome/plan-after-timeout.json --require-strategy
```

This example starts with a timeout and an independent count of zero. Both a rejected write and an in-flight write fit those observations. With the declared final-state capability, the strategy first waits for a definitive outcome and retries only after a confirmed rejection. Without that capability, the returned counterexample includes the possibility of a duplicate. The result contains the trace `assessment` and a `recovery` graph for its remaining states. An inconsistent trace has a null recovery graph. Use `--require-strategy` to return exit code 2 when no strategy is provided or the supplied model rules out a guarantee. A malformed file still returns 1. This analysis uses only the supplied model and performs no actions.

Verify a saved plan against a model and trace before relying on it:

```bash
mcp-lint outcome plan examples/outcome/plan-after-timeout.json > plan.json
mcp-lint outcome verify examples/outcome/plan-after-timeout.json plan.json
```

The check replays the supplied observations, compares the resulting states with the plan, and validates the strategy or counterexample. A successful result includes `verified: true` and `guaranteed: true` for a strategy or `guaranteed: false` for a counterexample. Use `--require-strategy` to require a verified strategy in CI. Exit code 0 means the certificate verified and met any strategy requirement. Exit code 2 means the certificate was rejected or the required strategy was absent. Exit code 1 means the input could not be read or interpreted, for example because of invalid JSON or an invalid trace model. The SDK offers the same evidence check as `verifyOutcomePlan`. Different traces can produce the same set of possible states.

To check a stored strategy before following it, pass the complete positive result and the model you intend to use.

```typescript
import { verifyRecoveryStrategy } from 'mcp-lint/outcome';

const certificate: unknown = JSON.parse(storedText);
if (!verifyRecoveryStrategy(possible, 'draft', actions, ['check', 'restore'], certificate)) {
  throw new Error('Stored strategy does not fit this model.');
}
```

The verifier checks every reachable step against the available actions and their possible observations. It verifies that every branch reaches the goal within the supplied policy's exact worst-case number of steps. A slower valid policy can also pass. The guarantee depends on the accuracy of the supplied model.

Pass plain JSON with at most 4,096 steps. Negative results, malformed certificates and policies that fail these checks return `false`. Invalid model input can throw the same validation errors as `recoveryGraph`.

For an unresolved model, `counterexample.steps` records one obstructing response for every applicable action. A response can lead to a dead end or back to an earlier belief. The solver considers up to 4,096 reachable sets of possible states per evaluation and throws a `RangeError` above that limit. Model completeness determines how the result applies to a real system.

To check a saved negative result, call `verifyRecoveryCounterexample(initial, goal, actions, available, result)` from `mcp-lint/outcome`. It validates one possible non-goal response for every action the agent can take at each reachable belief. A valid graph can end at a dead end or revisit a belief. Adding a working recovery action can invalidate an older counterexample.

Capability search checks the current set, then single additions and pairs from the catalogue. The default budget is 64 evaluations, configurable from 1 to 128 through `{ maxEvaluations }`. An `evaluation-limit` result can contain some proven minimal solutions. A `not-found-within-two` result exhausts the single and paired additions.

---

## `mcp-lint preflight` — Runtime Decision Firewall

**Lint catches bad schemas. Preflight catches bad actions.**

At runtime, your agent is about to call a tool — delete a file, send a request, charge a card. Preflight sits between the agent and the action and answers:

- Is it allowed?
- How risky is it? (0.0–1.0 deterministic score)
- Is it reversible?
- Does it need human approval?
- Is there a safer alternative?

```bash
$ mcp-lint preflight action.json --policy preflight.yml

Preflight Decision
────────────────────────────────────────
Decision:      DENY
Risk score:    1.00
Reversibility: irreversible
Policies:      block-destructive-prod
Reasons:       base_shell, destructive_pattern, sensitive_target, irreversible_operation
```

### Action format

```json
{
  "tool_type": "shell",
  "tool_name": "bash",
  "action": "rm -rf /prod/data",
  "target": "/prod/data",
  "context": { "environment": "prod" }
}
```

### Policy file (YAML)

```yaml
version: 1
defaults:
  approval_threshold: 0.70
  block_threshold: 0.92

rules:
  - id: block-prod-delete
    when:
      tool_type: shell
      action_matches: ["rm -rf"]
      target_matches: ["/prod", "/etc"]
    effect: deny

  - id: rewrite-tmp-delete
    when:
      tool_type: shell
      action_matches: ["rm -rf ./tmp"]
    effect: allow_with_rewrite
    rewrite:
      tool_type: file_delete
      action: move_to_trash
      target: ./tmp

  - id: approval-payments
    when:
      tool_type: payment
    effect: require_approval
```

Sample policies in `examples/policies/`: `default.yml`, `strict.yml`, `permissive-dev.yml`.

### SDK — embed in your MCP server or agent runtime

```typescript
import { preflight, loadPolicy } from 'mcp-lint/preflight';

const policy = await loadPolicy('./preflight.yml');

const decision = preflight(
  {
    tool_type: 'shell',
    tool_name: 'bash',
    action: 'rm -rf /tmp',
    target: '/tmp',
  },
  policy,
);

if (decision.decision === 'deny') {
  throw new Error(`Blocked: ${decision.reasons.join(', ')}`);
}
if (decision.decision === 'require_approval') {
  await askUser(decision);
}
if (decision.decision === 'allow_with_rewrite') {
  return executeSafer(decision.safe_alternative);
}
```

### Exit codes

| Code | Meaning |
|------|---------|
| `0`  | allow / allow_with_rewrite |
| `1`  | require_approval |
| `2`  | deny / error |

Use them directly in shell wrappers or CI gates.

---

## Recovery and response validation

The `responses` command validates saved MCP tool call responses against declared schemas. The Recovery scorer reports a verdict, supporting evidence, and a proposed next step for each saved failure. Its results describe the supplied records. Measuring recovery effectiveness requires a separate evaluation on representative tool calls and verified outcomes.

## `mcp-lint recover` — Can the agent get back up?

Schema lint does not say what happens when a tool fails. `recover` reads the error text and checks four things an agent limited to MCP tools needs:

- A credential or permission error names a tool on this server, such as `login`.
- Retry advice accounts for the recorded operation and the evidence about side effects. Timeouts can leave the execution state unknown.
- The next step is not a terminal command, a config edit, or a web page.
- The failure is not silent, and a hang is cut off at 15 seconds.

```bash
$ mcp-lint recover examples/recover/bad-credential.json

search#1
  ✖ Credential or permission error does not name a tool on this server. Say which tool to call, for example `login`, then retry.
    [recover/names-tool] permanent
  ✖ Next step asks for a terminal command, which an agent limited to MCP tools cannot do. Name a tool from this server instead.
    [recover/agent-reachable] permanent

search#2
  ✖ Retry text does not name the call to repeat. Name `search` instead of "wait and retry".
    [recover/names-retry] transient

3 errors, 1 recoverable of 3, 1 transient, 2 permanent
```

`rate_limit` and `timeout` count as transient. Every other kind counts as permanent. Exit `1` when any sample has an error. Exit `0` when every scored failure is recoverable.

A live probe lists tools and does not call them. Calling tools requires both `--sandbox` and `--invoke`. Tools with no required arguments are still skipped, so an empty call cannot fire a tool that declares no inputs.

```bash
mcp-lint recover --server stdio -- node server.js
mcp-lint recover --server stdio --sandbox --invoke -- node server.js
mcp-lint recover errors.json --hang-ms 8000 --format json
```

File shape:

```json
{
  "tools": ["login", "search"],
  "samples": [
    {
      "tool": "search",
      "kind": "credential",
      "message": "Unauthorized. Call the login tool, then retry search."
    }
  ]
}
```

`kind` is `credential`, `permission`, `rate_limit`, `explicit`, `silent`, `timeout`, or `malformed`.

```typescript
import { scoreRecovery } from 'mcp-lint/recover';

const report = scoreRecovery(
  [{ tool: 'search', kind: 'rate_limit', message: 'Wait before retrying.' }],
  { tools: ['login', 'search'] },
);
```

---

## MCP Server

`mcp-lint` also ships as a stdio MCP server for Claude Desktop, Claude Code, Cursor, VS Code, and registry scanners such as Glama.

```bash
npm exec --yes --package mcp-lint@latest -- mcp-lint-server
```

Client config:

```json
{
  "mcpServers": {
    "mcp-lint": {
      "command": "npm",
      "args": ["exec", "--yes", "--package", "mcp-lint@latest", "--", "mcp-lint-server"]
    }
  }
}
```

Available MCP tools:

| Tool | Purpose |
|------|---------|
| `mcp_lint_list_rules` | List built-in rules, clients, severities, and fixability |
| `mcp_lint_explain_rule` | Explain one rule with examples and auto-fix notes |
| `mcp_lint_check_tools` | Lint MCP tool schemas passed as JSON |
| `mcp_lint_fix_tools` | Return safely auto-fixed tool schemas without writing files |
| `mcp_lint_preflight_action` | Score a proposed agent action and return allow/deny/approval/rewrite |
| `mcp_lint_score_recovery` | Score a recorded tool failure for whether an agent can recover |
| `mcp_lint_assess_outcome_trace` | Assess saved observations against a supplied model using the JSON fields from `outcome trace` |

All server tools are read-only from the host perspective: they return diagnostics, fixed JSON, or policy decisions and never execute the action being evaluated.

### Docker

```bash
docker build -t mcp-lint-server .
docker run --rm -i mcp-lint-server
```

The repository includes `glama.json` and a production Dockerfile so MCP directories can build, start, and introspect the server.

---

## Site

The proof page is in `site/` and displays the version it was built for. It runs the same recovery scorer, schema linter, and preflight function as the CLI. The check bench uses the same error index, title collapse, and next step as the terminal. `catalog` lints the resources and prompts it listed.

```bash
npm run site
```

The public page is https://mcp-lint-alpha.vercel.app/. The same page runs locally:

```bash
npm run site
```

Open http://127.0.0.1:4731. The built page is not part of the npm package.

---

## License

MIT © Robert
