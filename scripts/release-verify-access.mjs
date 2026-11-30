import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';

const env = process.env;
assert.equal(env.GITHUB_ACTIONS, 'true');
assert.equal(env.GITHUB_REPOSITORY, 'robert19001-cmyk/mcp-lint');
assert.equal(env.GITHUB_REF, 'refs/heads/main');
assert.match(env.VERCEL_PROJECT_ID ?? '', /^prj_[A-Za-z0-9]+$/);
assert.match(env.VERCEL_TEAM_ID ?? '', /^team_[A-Za-z0-9]+$/);
assert.ok(env.VERCEL_TOKEN, 'Vercel token missing');

const url = new URL('/v9/projects/' + env.VERCEL_PROJECT_ID, 'https://api.vercel.com');
url.searchParams.set('teamId', env.VERCEL_TEAM_ID);
const response = await fetch(url, {
  method: 'GET',
  headers: { Authorization: 'Bearer ' + env.VERCEL_TOKEN, 'Cache-Control': 'no-cache' },
  redirect: 'error',
  signal: AbortSignal.timeout(15_000),
});
assert.ok(response.ok, 'Vercel project read failed with HTTP ' + response.status);
const { id } = await response.json();
assert.ok(id === env.VERCEL_PROJECT_ID, 'Vercel returned a different project');
const result = 'Protected environment can read the configured Vercel project.';
console.log(result);
if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, result + '\n');
