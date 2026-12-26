# A passing order test can still fail after one timeout

Retry Lab starts before the first submission. The original order example starts after an incident. This difference lets the planner choose the first tool and examine transport failures during recovery itself.

This feature is on the development branch. Build from the repository root with Node 24.

```sh
npm ci --ignore-scripts
npm run build
cd examples/outcome/orders
cli=../../../dist/index.js
node "$cli" outcome resilience checkout.json before.json --losses 3 --summary
node "$cli" outcome resilience deduplicated.json after.json --losses 3 --max-calls 4 --forbid-blind-risk --summary
# Expected exit 2. Compare the candidate with the previous contract.
node "$cli" outcome resilience checkout.json after.json --before before.json --format markdown
```

| Maximum ambiguous timeouts | Required status | Optional status | Stable key, server deduplicates |
| ---: | ---: | ---: | ---: |
| 0 | 1 | 1 | 1 |
| 1 | 3 | No plan | 2 |
| 2 | 5 | No plan | 3 |
| 3 | 7 | No plan | 4 |

Numbers count tool calls in a shortest worst-case policy, including lost attempts. There is no probability model. The first strategy checks status after a lost write. It retries only when absence is established. The second version permits an empty reply, so the agent cannot always tell a missing order from a completed one. The third column changes the **server model** to assume one stable key from the first request and atomic deduplication throughout. It reuses the candidate tool list to isolate the effect of this assumption. A tool annotation alone cannot establish that behavior.

## Interactive example

Run `npm run site:build` at the repository root and serve `site/dist` with a local static server. Open `/studio/resilience/`, select Timeout, then choose a status. Disable the required field and repeat with deduplication. Export includes the selected synthetic model, tool snapshot and its report.

## Use in CI

```sh
node "$cli" outcome resilience checkout.json before.json --losses 2 --max-calls 5 --format markdown >> "$GITHUB_STEP_SUMMARY"
```

Exit 0 passes. Exit 2 means no plan, a budget violation, a failure under an enabled policy or an evidence mismatch. Exit 1 covers invalid input or resource limits. A slower plan passes unless it exceeds a configured budget. A comparison uses one behavior model for both tool lists. Model behavior changes in separate runs. Use reviewed scenarios and a trusted baseline.

- Full JSON includes state names, observations and tool names. Keep it private. Use `--summary` or `--format markdown` for aggregate output.
- To check a saved full report, repeat the same command with `--verify report.json`. Matching a failing result still exits 2. Recalculation does not attest to the source of the inputs.
- Each policy starts at step 0. A null tool means stop. Choose a branch by matching the projected required reply fields or the distinct timeout event. The branch's next index selects the next step. A rejected case has a counterexample with an adverse response for each applicable action.
- A blind retry witness marks a direct transition into a declared forbidden state if the caller repeats the tool instead of following the selected policy after a timeout. It applies to that policy only. Absence of witnesses alone cannot certify blind retries. With no policy, the risk count is unavailable.
- The SDK entry point is `assessResilience(model, tools, { losses: 2, before, maxCalls: 5 })` from the branch build of `mcp-lint/outcome`.

## Assumptions and limits

Each timeout consumes one unit of a shared budget anywhere in the workflow. It combines the unchanged source state with every modeled destination. The agent cannot distinguish a dropped request from a lost reply. Normal replies consume no budget. The solver expands the state with remaining losses and checks a strategy or counterexample for each budget until the first failure. A larger budget includes that failure. A synthetic finish step maps all goal copies to one terminal and is excluded from reported call counts.

Only declared transitions are possible. Missing edges disable actions. Forbidden states have no exits. One action per capability, 0–3 losses, at most 512 edges, 128 initial entries and 4096 reachable beliefs per solve. See the [schema restrictions](README.md). Pending writes, stale reads, expiring keys, compensation and concurrent actors must be explicitly modeled if applicable. These results concern the existence of a policy. They do not measure whether an LLM follows it or a service implements its declared semantics.
