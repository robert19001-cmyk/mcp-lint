import { setTimeout as sleep } from 'node:timers/promises';

export class TemporaryReleaseReadError extends Error {
  constructor(message, retryAfterMs = 0) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

export class ReleaseReadExhausted extends Error {}

function retryAfterDelay(header, now) {
  if (!header) return 0;
  if (/^\d+$/.test(header)) return Number(header) * 1_000;
  const time = Date.parse(header);
  return Number.isFinite(time) ? Math.max(0, time - now) : 0;
}

function isTransportFailure(error) {
  return error instanceof TypeError || error?.name === 'TimeoutError';
}

/**
 * Performs one GET. Missing resources can be observations without being HTTP
 * failures. Only transient cases go back to the caller's retry loop.
 */
export async function fetchReleaseJson(url, {
  allowMissing = false,
  headers,
  timeoutMs = 15_000,
  fetchImpl = fetch,
  now = Date.now,
} = {}) {
  const target = new URL(url);
  if (target.protocol !== 'https:') throw new Error('Release metadata requires HTTPS');
  const description = target.hostname + ' GET';
  let response;
  try {
    response = await fetchImpl(target, {
      headers: { ...headers, 'Cache-Control': 'no-cache, max-age=0' },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (!isTransportFailure(error)) throw error;
    throw new TemporaryReleaseReadError(description + ' network or timeout error');
  }
  if (allowMissing && response.status === 404) return null;
  if (!response.ok) {
    const message = description + ' HTTP ' + response.status;
    if (response.status === 408 || response.status === 429 || response.status >= 500 && response.status < 600) {
      throw new TemporaryReleaseReadError(message, retryAfterDelay(response.headers.get('retry-after'), now()));
    }
    throw new Error(message);
  }
  try {
    return await response.json();
  } catch (error) {
    if (!isTransportFailure(error)) throw error;
    throw new TemporaryReleaseReadError(description + ' response was interrupted');
  }
}

/**
 * Retry a read after a transient error, or after an absent observation when
 * waiting for visibility. Probes receive a per-request timeout within budget.
 * Never pass a write operation to this helper.
 */
export async function retryReleaseRead(probe, description, {
  waitForVisibility = false,
  budgetMs = 60_000,
  maxAttempts = 24,
  firstDelayMs = 3_000,
  maxDelayMs = 45_000,
  now = Date.now,
  pause = sleep,
  random = Math.random,
  onRetry,
} = {}) {
  const deadline = now() + budgetMs;
  let reason = 'not publicly visible';

  for (let attempt = 0; attempt < maxAttempts && now() < deadline; attempt += 1) {
    let retryAfterMs = 0;
    try {
      const result = await probe(Math.max(1, Math.min(15_000, deadline - now())));
      if (!waitForVisibility || result !== null) return result;
      reason = 'not publicly visible';
    } catch (error) {
      if (!(error instanceof TemporaryReleaseReadError)) throw error;
      retryAfterMs = error.retryAfterMs;
      reason = error.message;
    }
    if (attempt + 1 === maxAttempts) break;
    const backoff = Math.min(maxDelayMs, firstDelayMs * 2 ** attempt);
    const jittered = Math.min(maxDelayMs, Math.round(backoff * (0.75 + random() * 0.5)));
    const wait = Math.max(jittered, retryAfterMs);
    if (now() + wait >= deadline) break;
    onRetry?.({ wait, reason });
    await pause(wait);
  }
  throw new ReleaseReadExhausted(description + ': read window exhausted (' + reason + ')');
}
