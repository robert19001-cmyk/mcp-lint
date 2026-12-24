import { expect, it } from 'vitest';
import check from '../api/check.cjs';

async function request(tools, headers = {}, method = 'POST') {
  const res = {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; },
  };
  await check({ method, headers, body: { tools } }, res);
  return res;
}
const tool = schema => ({ name: 'read', description: 'Read an item', inputSchema: { type: 'object', ...schema } });
it('counts only valid requests and enforces the free limit without a payment backend', async () => {
  const headers = { 'x-forwarded-for': '192.0.2.1' };
  expect((await request([], headers, 'GET')).code).toBe(405);
  expect((await request(null, headers)).code).toBe(400);
  for (let i = 1; i <= 20; i++) {
    expect((await request([tool({})], headers)).body).toMatchObject({ ok: true, score: 100, free_left_today: 20 - i });
  }
  expect((await request([], { ...headers, 'x-mcp-lint-key': 'unverified' })).code).toBe(429);
});
it('reports malformed keyword values without throwing', async () => {
  const result = await request([tool({ properties: 'text', required: ['x'] }), tool({ properties: [] }), tool({ required: [1] }), tool({ properties: { x: null } })]);
  expect(result.body.ok).toBe(false);
  expect(result.body.issues.filter(i => i.level === 'error')).toHaveLength(4);
});
it('checks own properties only', async () => {
  expect((await request([tool({ required: ['constructor'] })])).body.issues[0].level).toBe('warning');
});
