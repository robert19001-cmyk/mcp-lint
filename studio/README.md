# MCP-Lint Studio

[Public preview](https://mcp-lint.robert19001-cmyk.workers.dev/) · [order examples](../examples/outcome/orders/README.md)

The public build serves local analysis and planned pricing. It has no billing client, credentials or database. The hosted build is an experimental, separate Worker. Neither build is bundled into the CLI.

## Build and test

Use Node 24. From the repository root run

```sh
npm ci --ignore-scripts
npm run build
npm test
cd studio
npm ci --ignore-scripts
npm run build
npm test
```

The build produces two ES modules under `studio/dist`. Deploy `preview.mjs` as a standalone Worker for the public demo. Deploy `worker.mjs` separately to test hosting. Both embed their static files. The browser runs recovery analysis in a local worker. Only user-selected state labels and signal values enter the generated model. Inspect downloads before sharing. Local does not mean anonymous browsing. The host can see HTTP requests for application resources.

## Hosted sandbox

1. Create a dedicated D1 database, run [schema.sql](schema.sql) on the empty database and bind it as `DB`. Keep test and live databases separate.
2. Use an approved Stripe sandbox. Create two monthly USD licensed recurring prices for Pro ($9) and Team ($29). Check eligibility for [Managed Payments](https://docs.stripe.com/payments/managed-payments/eligibility) including the correct product tax category. Enable a customer portal for payment method updates and cancellation. This build does not support self-service plan changes.
3. Set `ORIGIN` to the canonical HTTPS origin without a trailing slash. Set `TEST_WORKSPACES` to comma-separated lowercase SHA-256 hex digests of the approved high-entropy sandbox workspace keys. Keep the keys private. Set `STRIPE_MODE=test`, `PRO_PRICE` and `TEAM_PRICE`. Store a sandbox key as a Worker secret named `STRIPE_SECRET_KEY`. Limit it to reading prices and subscriptions, creating and retrieving Checkout Sessions and creating billing portal sessions. Keep secrets out of Git, chat, logs, the browser bundle and CI.
4. Configure a Stripe snapshot webhook at `/api/webhook` for `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Set the Worker secret `STRIPE_WEBHOOK_SECRET` to that endpoint's signing secret. The app reads the current subscription on each restricted request. Checkout status alone never grants access. Missing configuration keeps billing disabled.
5. Check `GET /api/plans` reports test mode. Use a new random workspace key that you have allowlisted and save it securely before checkout. After Stripe redirects, re-enter the same key and load history. Test both plans, failed and delayed payments, repeated deliveries, portal cancellation, and immediate loss of access after subscription expiry. Save a comparison to create a project, issue a writer key, rotate it and verify the old key fails. Test reader access on Team. The automated tests use a simulated Stripe gateway, real Stripe signature verification and SQLite. They do not prove that the merchant is enabled or the sandbox has passed.

## Workspace access

The workspace key grants owner and billing access. Use a password manager. It is never stored in plaintext on the server. There is no email recovery. Never distribute this key to CI or project readers. Creating a replacement scoped key invalidates the previous key in that scope. Only a Team reader can read one project's history without the owner key. Writers can submit aggregate results for their assigned project only.

`POST /api/run` accepts a bearer key and a JSON object with exactly four fields. Example payload

```json
{"project":"orders","status":"preserved","singles":1,"pairs":0}
```

The service records the supplied counts, outcome and server time. These are client-reported summaries. Do not treat them as verified evidence. Avoid sensitive project names. Pro allows three projects with 100 results per project. Team allows 20 projects with 500 results each. Full evidence stays with the client. Access is checked against the exact price, currency, interval, customer, mode and active subscription.

## Release boundary

Keep the demo independent. Before opening sales verify the actual sandbox flow, merchant eligibility, region and tax coverage, terms, privacy, support, retention and deletion procedures, owner recovery, abuse controls and a separate production database. Live checkout requires both live bindings and the explicit `OPEN_SALES=managed-approved` server setting. The app requires Managed Payments and never retries a refused checkout as a direct sale. Remove the flag to disable the paid service. This does not cancel subscriptions or refund anyone. Resolve existing customer access and billing before withdrawing a live service.

### Recovery and sandbox regression

Before leaving for Checkout, export an encrypted backup, keep its passphrase separately and verify restoration. The browser encrypts only the key. Anyone with both items has the same access as the original key holder. A backup cannot revoke a copied key or recover a lost passphrase. There is no server-side reset.

For a **destructive test of disposable test projects only**, create two fresh invited workspaces, complete sandbox Checkout for Pro and Team respectively, then run
`node studio/sandbox-check.mjs --disposable-test-workspaces /absolute/private/path.json`.
Use a file outside Git with restricted permissions containing a JSON array of those two keys in that order. The script fills the project quotas, replaces and revokes scoped keys for qa-1, and verifies project isolation. It never submits payment details. Cancel both test renewals in the portal afterwards.
