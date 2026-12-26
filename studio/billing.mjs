import Stripe from 'stripe';

import {tiers} from './plans.mjs';
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
function reject(status, error) { throw json({ error }, status); }
const digest = async key => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(key))), n => n.toString(16).padStart(2, '0')).join('');

async function bodyOf(req, limit) {
  let size = 0, text = '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  if (req.body) for await (const chunk of req.body) {
    size += chunk.length;
    if (size > limit) reject(413, 'Request too large');
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

function configured(env) {
  const live = env.STRIPE_MODE === 'live';
  return !!(env.DB && ((live && env.OPEN_SALES === 'managed-approved') || env.STRIPE_MODE === 'test') &&
    (env.STRIPE_MODE === 'test' ? ['rkcs_', 'rk_', 'sk_'] : ['rk_', 'sk_']).some(prefix => env.STRIPE_SECRET_KEY?.startsWith(prefix + (live ? 'live_' : 'test_'))) &&
    env.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_') && env.ORIGIN?.startsWith('https://') &&
    env.PRO_PRICE?.startsWith('price_') && env.TEAM_PRICE?.startsWith('price_') &&
    env.PRO_PRICE !== env.TEAM_PRICE);
}

function checkPrice(price, plan, env) {
  if (price?.id !== (plan === 'pro' ? env.PRO_PRICE : env.TEAM_PRICE) ||
    price.currency !== 'usd' || price.unit_amount !== tiers[plan].usd * 100 ||
    price.recurring?.interval !== 'month' || price.recurring.interval_count !== 1 ||
    price.recurring.usage_type !== 'licensed' || price.livemode !== (env.STRIPE_MODE === 'live'))
    reject(409, 'Stripe plan does not match the advertised price');
}

export async function api(req, env, gateway) {
  try {
    const { pathname, origin } = new URL(req.url);
    const ready = configured(env) && origin === env.ORIGIN;
    if (pathname === '/api/plans' && req.method === 'GET')
      return json({ tiers, mode: ready ? env.STRIPE_MODE : 'preview' });
    if (!ready) reject(503, 'Billing is disabled in this preview');
    if (req.method !== 'POST') reject(405, 'POST required');
    const stripe = gateway ?? new Stripe(env.STRIPE_SECRET_KEY, {
      httpClient: Stripe.createFetchHttpClient(), maxNetworkRetries: 1, timeout: 5000,
    });
    const sql = (query, ...values) => env.DB.prepare(query).bind(...values);
    const workspace = key => sql('SELECT * FROM workspaces WHERE owner=?', key).first();
    // Only the exact Checkout Session created for this workspace may bind its customer.
    async function bind(session, expected) {
      if (session.id !== expected.checkout || session.client_reference_id !== expected.owner ||
        !session.managed_payments?.enabled || session.mode !== 'subscription' || session.status !== 'complete' ||
        session.payment_status !== 'paid' || session.livemode !== (env.STRIPE_MODE === 'live') ||
        typeof session.subscription !== 'string' || typeof session.customer !== 'string' ||
        typeof session.client_reference_id !== 'string') return;
      await sql('UPDATE workspaces SET customer=?, subscription=? WHERE owner=? AND checkout=? AND subscription IS NULL',
        session.customer, session.subscription, session.client_reference_id, session.id).run();
    }
    if (pathname === '/api/webhook') {
      const raw = await bodyOf(req, 256000);
      let event;
      try {
        event = await stripe.webhooks.constructEventAsync(raw, req.headers.get('stripe-signature') ?? '',
          env.STRIPE_WEBHOOK_SECRET, 300, Stripe.createSubtleCryptoProvider());
      } catch { reject(400, 'Invalid webhook signature'); }
      if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type))
      {
        const ref = event.data.object;
        if (typeof ref.client_reference_id !== 'string') return json({ received: true });
        const saved = await workspace(ref.client_reference_id);
        if (saved && !saved.checkout) reject(503, 'Retry after Checkout is saved');
        if (saved?.checkout === ref.id && !saved.subscription)
          await bind(await stripe.checkout.sessions.retrieve(ref.id), saved);
      }
      return json({ received: true });
    }
    if (req.headers.has('origin') && req.headers.get('origin') !== origin) reject(403, 'Origin denied');
    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('authorization') ?? '')?.[1];
    if (!token) reject(401, 'Workspace key required');
    const key = await digest(token);
    let data;
    try { data = JSON.parse((await bodyOf(req, 2048)) || '{}'); }
    catch (e) { if (e instanceof Response) throw e; reject(400, 'Invalid JSON'); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) reject(400, 'Expected object');
    const grant = await sql('SELECT owner,slug,writer FROM projects WHERE writer=? OR reader=?',key,key).first();
    const owner = grant?.owner ?? key;
    let account = await workspace(owner);
    if (pathname === '/api/checkout') {
      if (env.STRIPE_MODE === 'test' && !env.TEST_WORKSPACES?.split(',').includes(key))
        reject(403, 'Checkout is restricted to invited sandbox workspaces');
      if (grant || typeof data.plan !== 'string' || !Object.hasOwn(tiers, data.plan)) reject(400, 'Invalid plan or key');
      const plan = data.plan;
      if (account?.subscription) reject(409, 'Manage your existing subscription in the portal');
      if (account?.checkout) {
        const old = await stripe.checkout.sessions.retrieve(account.checkout);
        if (old.id !== account.checkout || old.client_reference_id !== owner || old.mode !== 'subscription' ||
            old.livemode !== (env.STRIPE_MODE === 'live')) reject(409, 'Checkout mismatch');
        if (old.status === 'open' && old.url && account.plan === plan && old.managed_payments?.enabled)
          return json({ url: old.url });
        if (old.status !== 'expired') reject(409, 'Checkout already pending. Reopen the original plan.');
      }
      const price = await stripe.prices.retrieve(plan === 'pro' ? env.PRO_PRICE : env.TEAM_PRICE);
      checkPrice(price, plan, env);
      if (!price.active) reject(409, 'Plan unavailable');
      const params = JSON.stringify({
        mode: 'subscription', client_reference_id: owner, managed_payments: {enabled:true},
        line_items: [{ price: price.id, quantity: 1 }],
        success_url: origin + '/?checkout=return#workspace', cancel_url: origin + '/#workspace',
      });
      // One durable intent per workspace. Reuse its payload and Stripe idempotency key after a timeout.
      if (!account || account.checkout) {
        await sql('INSERT INTO workspaces(owner,plan,created,intent,payload) VALUES(?,?,?,?,?) ON CONFLICT(owner) DO UPDATE SET checkout=NULL,plan=excluded.plan,created=excluded.created,intent=excluded.intent,payload=excluded.payload WHERE subscription IS NULL AND checkout=?',
          owner, plan, Date.now(), crypto.randomUUID(), params, account?.checkout ?? '').run();
      }
      account = await workspace(owner);
      if (account.plan !== plan || account.payload !== params || account.subscription ||
          Date.now() - account.created >= 23 * 3600000) reject(409, 'Review pending Checkout before retrying');
      const session = await stripe.checkout.sessions.create(JSON.parse(account.payload), { idempotencyKey: account.intent });
      if (session.mode !== 'subscription' || session.client_reference_id !== owner || !session.managed_payments?.enabled ||
          session.livemode !== (env.STRIPE_MODE === 'live') || session.status !== 'open' || !session.url)
        reject(409, 'Unexpected Checkout configuration');
      await sql('UPDATE workspaces SET checkout=? WHERE owner=? AND intent=? AND checkout IS NULL',
        session.id,owner,account.intent).run();
      if ((await workspace(owner)).checkout !== session.id) reject(409, 'Checkout changed');
      return json({ url: session.url });
    }
    if (!account) reject(401, 'Unknown workspace');
    if (!account.checkout) reject(409, 'Resume checkout first');
    if (!account.subscription) {
      await bind(await stripe.checkout.sessions.retrieve(account.checkout), account);
      account = await workspace(owner);
      if (!account.subscription) reject(402, 'Checkout pending');
    }
    if (pathname === '/api/portal' && !grant) {
      const portal = await stripe.billingPortal.sessions.create({ customer: account.customer, return_url: origin + '/#workspace' });
      return json({ url: portal.url });
    }
    // Read through to Stripe. Delayed or reordered events cannot re-enable a canceled plan.
    const sub = await stripe.subscriptions.retrieve(account.subscription);
    if (sub.id !== account.subscription || sub.items.has_more || sub.livemode !== (env.STRIPE_MODE === 'live') || sub.customer !== account.customer || sub.status !== 'active' || sub.items.data.length !== 1 ||
        sub.items.data[0].quantity !== 1) reject(402, 'Active subscription required');
    const plan = account.plan;
    checkPrice(sub.items.data[0].price, plan, env);
    const limits = tiers[plan];
    const writer = grant?.writer === key;
    if (grant && !writer && plan !== 'team') reject(403, 'Team plan required');
    if (pathname === '/api/history' && !writer) {
      const runs = await sql('SELECT slug,at,status,singles,pairs FROM runs WHERE owner=? AND (? IS NULL OR slug=?) ORDER BY id DESC LIMIT ?',
        owner, grant?.slug ?? null, grant?.slug ?? null, limits.projects * limits.runs).all();
      return json({ plan, cancelAt: sub.cancel_at ?? null, role: grant ? 'reader' : 'owner', runs: runs.results });
    }
    if (grant && (pathname !== '/api/run' || !writer)) reject(403, 'Access denied');
    const slug = data.project;
    if (typeof slug !== 'string' || !/^[a-z0-9-]{1,48}$/.test(slug)) reject(400, 'Use a short project slug');
    if (pathname === '/api/key' && !grant) {
      const role = data.role;
      if (typeof role !== 'string' || (role !== 'writer' && !(role === 'reader' && plan === 'team'))) reject(403, 'Invalid scope');
      if (data.revoke !== undefined && typeof data.revoke !== 'boolean') reject(400, 'Invalid revocation flag');
      const secret = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
      const result = await sql('UPDATE projects SET ' + role + '=? WHERE owner=? AND slug=?',
        data.revoke ? null : await digest(secret),owner,slug).run();
      if (!result.meta.changes) reject(404, 'Save the first run before issuing a key');
      return json({ key: data.revoke ? null : secret });
    }
    if (pathname !== '/api/run' || (grant && (!writer || grant.slug !== slug))) reject(403, 'Access denied');
    const {status, singles, pairs} = data;
    if (Object.keys(data).length !== 4 || !['lost','preserved','gained','unrecoverable'].includes(status) ||
      ![singles,pairs].every(x => Number.isInteger(x) && x >= 0 && x <= 64) || singles + pairs > 64)
      reject(400, 'Only aggregate report data is accepted');
    if (!grant) await sql('INSERT OR IGNORE INTO projects(owner,slug) SELECT ?,? WHERE (SELECT COUNT(*) FROM projects WHERE owner=?) < ?',
      owner,slug,owner,limits.projects).run();
    if (!await sql('SELECT slug FROM projects WHERE owner=? AND slug=?',owner,slug).first())
      reject(409, 'Project limit reached');
    await env.DB.batch([
      sql('INSERT INTO runs(owner,slug,at,status,singles,pairs) VALUES(?,?,?,?,?,?)',owner,slug,Date.now(),status,singles,pairs),
      sql('DELETE FROM runs WHERE owner=? AND slug=? AND id NOT IN (SELECT id FROM runs WHERE owner=? AND slug=? ORDER BY id DESC LIMIT ?)',
        owner,slug,owner,slug,limits.runs),
    ]);
    return json({ saved: true });
  } catch (e) {
    return e instanceof Response ? e : json({ error: 'Billing or storage unavailable' }, 503);
  }
}
