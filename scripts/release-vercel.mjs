import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

const [directory, stage] = process.argv.slice(2);
const g = process.env;
const { version, commit, hashes } = JSON.parse(readFileSync(join(directory, 'manifest.json')));
const productHash = hashes['product-release.json'];
assert.match(productHash, /^[0-9a-f]{64}$/);
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const productRelease = readFileSync(join(directory, 'product-release.json'));
assert.equal(sha256(productRelease), productHash);
assert.equal(JSON.parse(productRelease).commit, commit);
assert.equal(JSON.parse(productRelease).version, version);
const productionHost = 'mcp-lint-alpha.vercel.app';
const repo = 'robert19001-cmyk/mcp-lint';
const packageName = 'io.github.robert19001-cmyk/mcp-lint';

assert.ok(['stage', 'promote'].includes(stage));
assert.equal(g.RELEASE_ENABLED, 'true');
assert.equal(g.GITHUB_ACTIONS, 'true');
assert.equal(g.GITHUB_REPOSITORY, repo);
assert.equal(g.GITHUB_REF, 'refs/heads/main');
assert.equal(g.GITHUB_SHA, commit);
assert.match(commit, /^[0-9a-f]{40}$/);
assert.match(version, /^[0-9]+\.[0-9]+\.[0-9]+$/);
assert.match(g.VERCEL_PROJECT_ID, /^prj_[A-Za-z0-9]+$/);
assert.match(g.VERCEL_TEAM_ID, /^team_[A-Za-z0-9]+$/);
assert.ok(g.VERCEL_TOKEN);
assert.ok(g.GH_TOKEN);

function report(message) {
  console.log(message);
  if (g.GITHUB_STEP_SUMMARY) appendFileSync(g.GITHUB_STEP_SUMMARY, '- ' + message + '\n');
}

async function request(url, options = {}) {
  return fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    ...options,
  });
}

async function checked(response) {
  if (!response.ok) throw new Error(new URL(response.url).hostname + ' HTTP ' + response.status);
  return response;
}

async function vercel(route, parameters = {}, method = 'GET') {
  const url = new URL(route, 'https://api.vercel.com');
  url.search = new URLSearchParams({ teamId: g.VERCEL_TEAM_ID, ...parameters });
  const response = await checked(await request(url, {
    headers: { Authorization: 'Bearer ' + g.VERCEL_TOKEN },
    method,
  }));
  return method === 'GET' ? response.json() : undefined;
}

function getDeployment(identifier) {
  return vercel('/v13/deployments/' + identifier);
}

async function verifyCurrentMain() {
  const response = await checked(await request('https://api.github.com/repos/' + repo + '/git/ref/heads/main', {
    headers: { Authorization: 'Bearer ' + g.GH_TOKEN, 'Cache-Control': 'no-cache' },
  }));
  assert.equal((await response.json()).object.sha, commit, 'Main advanced before Vercel promotion');
}

async function verifySite(hostname, protectedDeployment) {
  assert.match(hostname, /^[a-z0-9-]+\.vercel\.app$/);
  const origin = 'https://' + hostname;
  const headers = { 'Cache-Control': 'no-cache' };
  if (protectedDeployment && g.VERCEL_AUTOMATION_BYPASS_SECRET) {
    headers['x-vercel-protection-bypass'] = g.VERCEL_AUTOMATION_BYPASS_SECRET;
  }
  const manifestAddress = origin + '/release.json?sha=' + commit;
  const rawManifest = Buffer.from(await (await checked(await request(manifestAddress, { headers }))).arrayBuffer());
  assert.equal(sha256(rawManifest), productHash, 'Product manifest differs from approved artifact');
  const manifest = JSON.parse(rawManifest);
  assert.equal(manifest.version, version);
  assert.equal(manifest.commit, commit);
  const html = await (await checked(await request(origin + '/', { headers }))).text();
  assert.ok(html.includes('mcp-lint@' + version), 'Site install command is out of sync');
  const bundle = html.match(/<script\b[^>]*\bsrc="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(bundle, 'Demonstrator entry bundle was not found');
  await checked(await request(origin + bundle, { headers }));
}

async function publicationVisible() {
  const [published, registry] = await Promise.all([
    request('https://registry.npmjs.org/mcp-lint/latest'),
    request('https://registry.modelcontextprotocol.io/v0.1/servers/' + encodeURIComponent(packageName) + '/versions/latest'),
  ]);
  assert.equal((await (await checked(published)).json()).version, version);
  assert.equal((await (await checked(registry)).json()).server.version, version);
}

async function approvedDeployment() {
  const list = await vercel('/v7/deployments', {
    projectId: g.VERCEL_PROJECT_ID, target: 'production', limit: '100',
  });
  const matching = list.deployments.filter((item) => item.target === 'production' &&
    item.meta?.mcpLintReleaseSha === commit && item.meta?.mcpLintManifest === productHash);
  assert.ok(matching.length <= 1, 'Multiple deployments carry the same approved artifact');
  if (!matching.length && list.pagination?.next) {
    throw new Error('Cannot prove previous staged deployment is absent');
  }
  return matching[0];
}

await verifyCurrentMain();
await publicationVisible();
let matched = await approvedDeployment();
if (stage === 'stage' && !matched) {
  const archive = join(directory, 'site-dist.tgz');
  assert.equal(sha256(readFileSync(archive)), hashes['site-dist.tgz']);
  const stageDir = mkdtempSync(join(tmpdir(), 'mcp-lint-stage-'));
  const output = join(stageDir, '.vercel', 'output');
  const staticDir = join(output, 'static');
  mkdirSync(staticDir, { recursive: true });
  execFileSync('tar', ['-xzf', archive, '-C', staticDir], { stdio: 'ignore', timeout: 20000 });
  assert.equal(sha256(readFileSync(join(staticDir, 'release.json'))), productHash);
  writeFileSync(join(output, 'config.json'), '{"version":3}');
  writeFileSync(join(stageDir, '.vercel', 'project.json'),
    JSON.stringify({ orgId: g.VERCEL_TEAM_ID, projectId: g.VERCEL_PROJECT_ID }));
  try { execFileSync('npx', ['--yes', '--package=vercel@55.0.0', 'vercel', 'deploy', '--prebuilt',
    '--prod', '--skip-domain', '--yes', '--token', g.VERCEL_TOKEN,
    '-m', 'mcpLintReleaseSha=' + commit, '-m', 'mcpLintManifest=' + productHash], {
    cwd: stageDir, stdio: ['ignore', 'pipe', 'pipe'], timeout: 180000,
    env: { ...g, VERCEL_TELEMETRY_DISABLED: '1' },
  }); } catch { throw new Error('Unable to stage verified Vercel output.'); }
  for (let attempt = 0; attempt < 16 && !matched; attempt += 1) {
    await delay(3000);
    matched = await approvedDeployment();
  }
}
assert.ok(matched?.state === 'READY', 'Approved staged output is not READY');
const id = matched.uid ?? matched.id;
assert.match(id, /^dpl_[A-Za-z0-9]+$/);
const candidate = await getDeployment(id);
assert.equal(candidate.projectId ?? candidate.project?.id, g.VERCEL_PROJECT_ID);
assert.equal(candidate.meta.mcpLintReleaseSha, commit);
assert.equal(candidate.meta.mcpLintManifest, productHash);
assert.equal(candidate.target, 'production');

const prior = await getDeployment(productionHost);
assert.equal(prior.projectId ?? prior.project?.id, g.VERCEL_PROJECT_ID);
await verifyCurrentMain();

if (stage === 'stage') {
  await verifySite(candidate.url, true);
  appendFileSync(g.GITHUB_OUTPUT, 'candidate=' + candidate.id + '\nprior=' + prior.id + '\n');
  report('Vercel stage ' + candidate.id + ' passed verification. Current production ' + prior.id);
} else {
  assert.equal(candidate.id, g.EXPECTED_DEPLOYMENT);
  assert.ok([g.PRIOR_DEPLOYMENT, candidate.id].includes(prior.id), 'Vercel production changed during release');
  if (prior.id !== candidate.id) {
    await verifySite(candidate.url, true);
    await vercel('/v10/projects/' + g.VERCEL_PROJECT_ID + '/promote/' + candidate.id, {}, 'POST');
  }
  for (let attempt = 0; attempt < 24; attempt++) {
    const current = await getDeployment(productionHost);
    if (current.id === candidate.id) {
      await verifySite(productionHost, false);
      report('Vercel production ' + current.id + ' points to ' + commit + ' with npm ' + version);
      process.exit(0);
    }
    assert.equal(current.id, prior.id, 'A different deployment became production during promotion');
    await delay(5_000);
  }
  throw new Error('Vercel production did not converge to the tested deployment');
}
