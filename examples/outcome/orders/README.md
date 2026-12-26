# Can I safely submit this order again?

[Retry Lab](RESILIENCE.md) starts before submission and tests up to three ambiguous timeouts anywhere in the workflow.

An order request timed out. The first model assumes the write has settled. Either the order is absent or exactly one exists. A second submission in the latter state creates a duplicate. We need a finite plan that always ends with exactly one order.

## Try it locally

Use this branch's build. The commands are unreleased. Run from the repository root.

```sh
npm ci --ignore-scripts
npm run build
cd examples/outcome/orders
cli=../../../dist/index.js
node "$cli" outcome audit scenario.json redundant.json --fail-on single --summary
node "$cli" outcome diff scenario.json before.json after.json --summary
```

The first command after setting the CLI path passes. The second deliberately exits 2.

| Case | What the agent can establish |
| --- | --- |
| [Before](before.json) | Read the required `committed` flag. If true, stop. Otherwise submit once. At most two calls. |
| [After](after.json) | Both status fields are optional. An empty reply fits both states. Stopping can leave zero orders and retrying can create two. The comparison returns `lost` and suggests requiring `committed` again. |
| [Redundant](redundant.json) | Either required field distinguishes the states. Only removing both defeats the plan. The audit reports the pair. |
| [Still pending](in-flight.json) | A pending order can look absent indefinitely and still commit. Even with both fields, a safe finite plan is missing. Model a definitive settlement check or a server-enforced idempotent submission if the system provides one. |

Try the stricter checks separately. Each should exit 2.

```sh
node "$cli" outcome audit scenario.json redundant.json --fail-on any --summary
node "$cli" outcome audit in-flight.json redundant.json --summary
```

## CI and evidence

Use a reviewed scenario and a trusted baseline. Run the following in a CI step with the same working directory and CLI path as above. Replace the candidate with the proposed snapshot. Keep the exit status intact.

```sh
node "$cli" outcome diff scenario.json before.json redundant.json > recovery.json
node "$cli" outcome diff scenario.json before.json redundant.json --verify recovery.json
```

- Exit 0 means the selected gate passed. Exit 1 signals an input or computation error. Exit 2 signals a failed gate or report mismatch.
- Diff passes on `preserved` or `gained`. It fails on `lost` and `unrecoverable`, including a failing baseline that remains broken.
- Audit reports minimal critical sets. Use `--fail-on single` to reject any critical singleton and `--fail-on any` to reject pairs as well. Incomplete searches, an unrecoverable baseline and no measurable fields always fail.
- Full JSON includes strategies or counterexamples and may contain private observations. Use `--summary` in logs to omit values, states and graphs. Tool and field names remain visible. Use `--verify` with full reports only. It recomputes the result, checks equality and applies the current gate. A matching report can still describe a failing candidate. This check does not authenticate the inputs.
- Repairs try restoring one removed field or tool at a time, then pairs if needed. A restored tool includes its old modeled fields. The search stops after the first successful size. The audit checks singles and pairs and skips supersets of critical singles. Each search allows 64 additional evaluations. Treat `limit` as partial. No larger sets are tested.

## Model another operation

Copy [scenario.json](scenario.json). List every possible state at the incident in `initial`, one final `goal`, and any forbidden states in `avoid`. Reaching a forbidden state loses even if compensation is available later.

For each action, set `capability` to the exact tool name. Add an edge for every possible result, including late writes and failures. Missing edges make the action unavailable in that state. Use the same keys on every observation of an action. Supply the facts as they would be observed if all modeled fields were present. Use `{}` when no response data is needed.

The checker exposes only required top-level fields in the tool's `outputSchema`. Optional or undeclared facts can always be missing. Recapture old snapshots that dropped output schemas. Tracked properties need an explicit scalar type and may use `enum` or `const`. Keep the schema flat. References, unions and nested tracked values are unsupported. Diff needs each modeled tool in at least one version. Audit needs every modeled tool.

The analysis assumes the same underlying transitions for both versions. It does not infer actual effects, validate input compatibility, execute tools or estimate incident frequency. Review the model against real traces and service guarantees. Use the SDK functions `diffRecovery(scenario, beforeTools, afterTools)` and `auditRecovery(scenario, tools)` from `mcp-lint/outcome` with arrays of tool definitions.

## Derive a draft from real exchanges (experimental)

Run these commands from this example directory after building the branch.

```sh
cli=../../../dist/index.js
node "$cli" outcome learn signals.json recordings.json > draft.json
node "$cli" outcome holdout scenario.json drift.json
```

[signals.json](signals.json) lists the trusted initial states, goal, forbidden states and fields to retain per tool. [recordings.json](recordings.json) contains synthetic paired JSON-RPC requests and responses with independent `from` and `to` labels. In production, join the calls to authoritative state transitions, for example a reconciliation log. Label pending writes explicitly. Never infer a final write from a successful transport response.

The importer accepts 1–50,000 matched successful calls. It keeps only named scalar signals, state labels and tool names. Whitelisted values may still be sensitive. Missing signals, errors, timeouts and mismatched IDs halt import. Review these failure paths separately and add their possible effects to your model. Duplicate observations collapse into one edge. Competing outcomes stay distinct. Split calls that have different semantics under the same name before import.

The envelope has status `review-required`. Inspect its `gaps` and each transition before saving just its `scenario` as a reviewed model. A gap may indicate an impossible action or missing evidence. The browser also offers a draft download for manual review.

Use calls from a separate time window for holdout. The [drift fixture](drift.json) deliberately contradicts the model at record 2. Expect `drift` and exit 2. Missing edge coverage alone yields `partial` and exit 2. Exit 0 means every recorded transition matched and every modeled edge appeared. It cannot certify unobserved behavior. A malformed record returns 1. SDK equivalents are `learnRecovery(settings, exchanges)` and `checkRecordings(model, exchanges)`.

[Try the browser preview](https://mcp-lint.robert19001-cmyk.workers.dev/). Select **Your files** to compare a reviewed model against before and after definitions, optionally with holdout calls. The browser accepts files up to 4 MB each and stops long analyses after 12 seconds.

## Use one offline CI gate

```sh
node ../../../dist/index.js outcome gate scenario.json before.json redundant.json recordings.json
```

This demonstration uses synthetic acceptance records. Use a separate independently labeled holdout set for real releases. Exit 0 requires a guaranteed plan in the supplied candidate model, a complete field audit, matching recorded transitions with full edge coverage and no critical single field. Add `--fail-on any` to reject a critical pair as well. A failed gate returns 2, invalid input returns 1. Missing measurements are never treated as zero. The compact JSON omits names, values and state labels. No upload is performed. Inspect `outcome diff`, `outcome audit` and `outcome holdout` locally for details.
