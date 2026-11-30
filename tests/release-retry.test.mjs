import { describe, expect, it, vi } from 'vitest';
import {
  fetchReleaseJson, ReleaseReadExhausted, retryReleaseRead, TemporaryReleaseReadError,
} from '../scripts/release-retry.mjs';

const url = 'https://registry.npmjs.org/archive-fixture/1.0.0';

function simulatedClock() {
  let time = 0;
  return {
    now: () => time,
    random: () => 0.5,
    pause: vi.fn(async wait => { time += wait; }),
  };
}

describe('bounded release reads', () => {
  it('allows visibility beyond the former two-minute window', async () => {
    const clock = simulatedClock();
    const record = { version: '1.0.0' };
    const probe = vi.fn(async () => clock.now() >= 185_000 ? record : null);
    expect(await retryReleaseRead(probe, 'npm', {
      ...clock, budgetMs: 480_000, waitForVisibility: true,
    })).toEqual(record);
    expect(clock.now()).toBeGreaterThan(120_000);
    expect(probe.mock.calls.every(([timeout]) => timeout > 0 && timeout <= 15_000)).toBe(true);
    expect(clock.pause.mock.calls.map(([wait]) => wait)).toEqual([3000, 6000, 12000, 24000, 45000, 45000, 45000, 45000]);
  });

  it('observes an initial absence without retrying when visibility is not expected', async () => {
    const probe = vi.fn(async () => null);
    expect(await retryReleaseRead(probe, 'preflight')).toBeNull();
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('honors Retry-After without exceeding its deadline', async () => {
    const clock = simulatedClock();
    const request = vi.fn().mockResolvedValueOnce(new Response('', {
      status: 429, headers: { 'Retry-After': '18' },
    })).mockResolvedValueOnce(Response.json({ version: '1.0.0' }));
    const find = () => fetchReleaseJson(url, { fetchImpl: request, now: clock.now });
    await expect(retryReleaseRead(find, 'npm', { ...clock, budgetMs: 25_000 }))
      .resolves.toEqual({ version: '1.0.0' });
    expect(clock.pause).toHaveBeenCalledWith(18_000);

    const throttle = vi.fn(async () => { throw new TemporaryReleaseReadError('rate limited', 30_000); });
    await expect(retryReleaseRead(throttle, 'npm', { ...clock, budgetMs: 25_000 }))
      .rejects.toBeInstanceOf(ReleaseReadExhausted);
    expect(throttle).toHaveBeenCalledTimes(1);
  });

  it('treats network and 5xx as transient while preserving manual redirect checks', async () => {
    const clock = simulatedClock();
    const fetchImpl = vi.fn()
      .mockRejectedValueOnce(new TypeError('network'))
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    const find = timeoutMs => fetchReleaseJson(url, { fetchImpl, timeoutMs });
    await expect(retryReleaseRead(find, 'release', clock)).resolves.toEqual({ ok: true });
    expect(fetchImpl.mock.calls.every(([, options]) => options.redirect === 'manual')).toBe(true);
    expect(clock.pause.mock.calls.map(([wait]) => wait)).toEqual([3000, 6000]);
  });

  it.each([301, 401, 403, 409])('does not retry permanent HTTP %s', async status => {
    const clock = simulatedClock();
    const fetchImpl = vi.fn(async () => new Response('', { status }));
    await expect(retryReleaseRead(() => fetchReleaseJson(url, { fetchImpl }), 'release', clock))
      .rejects.toThrow('HTTP ' + status);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(clock.pause).not.toHaveBeenCalled();
  });

  it('does not treat invalid content or a digest mismatch as temporary', async () => {
    const clock = simulatedClock();
    for (const failure of [new SyntaxError('unexpected JSON'), new Error('integrity mismatch')]) {
      const probe = vi.fn(async () => { throw failure; });
      await expect(retryReleaseRead(probe, 'release', clock)).rejects.toBe(failure);
      expect(probe).toHaveBeenCalledTimes(1);
    }
    expect(clock.pause).not.toHaveBeenCalled();
  });
});
