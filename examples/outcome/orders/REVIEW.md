# Check one agent run and cost ceiling

Development CLI. From the project root build with Node 24, then run these examples.

~~~sh
npm run build
cd examples/outcome/orders
cli=../../../dist/index.js
node "$cli" outcome review checkout.json before.json --costs costs.json --trace agent-run.json > review.json
# A two-loss policy can cost 26 cents. The sample cap is 17. Expected exit 2.
node "$cli" outcome review checkout.json before.json --costs costs.json --losses 2
# The candidate has no policy. Show verified model edits locally. Expected exit 2.
node "$cli" outcome review checkout.json after.json --suggest --details
~~~

Use one chronological run per file. Supply a JSON array with one tools/call request and either timeout:true or a matching successful JSON-RPC response per item. Tool errors are outside this format. A timeout is not equivalent to a known failure. The first deviation reports a one-based step. Incomplete runs point to the next required step. The checker compares tool names, timeouts and modeled required scalar signals only. It does not check arguments, idempotency key reuse or the server's real state. A deviation may reflect a different valid strategy. Test alternate policies separately.

The cost file assigns a nonnegative integer USD-cent cost to every attempted tool in the selected policy, including timeouts. Its optional maxCents is inclusive. These are sample estimates. The output is the maximum sum on any complete branch of the chosen minimum-call policy. It is neither the cheapest possible policy nor a prediction of incident frequency, refunds or business losses.

The optional repair search tests requiring one field or a pair of existing declared and modeled properties. It stops at the first successful size or after 32 evaluations. Every proposal reruns the transport planner. It never writes to the schema. Review real server behavior before making a field mandatory. This search does not validate costs or recorded runs after a hypothetical change. Re-run the review after implementation.

A failed policy returns null for cost and trace because there is no policy to replay. Exit 0 means the supplied checks pass, 1 means invalid input or a computation limit, and 2 means the policy or a supplied check failed. The default CLI output omits identifiers, raw values and tool arguments. Cost figures still appear. Use --details only locally to identify the suggested fields.
