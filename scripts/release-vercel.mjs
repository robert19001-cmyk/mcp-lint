import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fetchReleaseJson, retryReleaseRead, TemporaryReleaseReadError } from './release-retry.mjs';
import { verifyGitHubRelease } from './release-approved-artifact.mjs';
import { verifyPublishedMetadata, verifySiteContent } from './product-sync.mjs';

const [directory, stage] = process.argv.slice(2);
const g = process.env;
const manifest = readFileSync(join(directory, 'manifest.json'));
const approved = JSON.parse(manifest);
const { version, commit, hashes, integrity, mode } = approved;
const productHash = hashes['product-release.json'];
assert.match(productHash, /^[0-9a-f]{64}$/);
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const productRelease = readFileSync(join(directory, 'product-release.json'));
assert.equal(sha256(productRelease), productHash);
const product = JSON.parse(productRelease);
assert.equal(product.commit, commit);
assert.equal(product.version, version);
const serverBytes = readFileSync(join(directory, 'server.json'));
assert.equal(sha256(serverBytes), hashes['server.json'], 'Approved Registry manifest SHA-256');
const approvedServer = JSON.parse(serverBytes);
const productionHost = 'mcp-lint-alpha.vercel.app';
const repo = 'robert19001-cmyk/mcp-lint';
const packageName = 'io.github.robert19001-cmyk/mcp-lint';

assert.ok(['stage', 'promote'].includes(stage));
assert.ok(['package', 'site-only'].includes(mode));
assert.equal(g.RELEASE_ENABLED, 'true');
assert.equal(g.GITHUB_ACTIONS, 'true');
assert.equal(g.GITHUB_REPOSITORY, repo);
assert.equal(g.GITHUB_REF, 'refs/heads/main');
assert.match(commit, /^[0-9a-f]{40}$/);
assert.match(version, /^[0-9]+\.[0-9]+\.[0-9]+$/);
assert.match(integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
assert.match(g.GITHUB_SHA, /^[0-9a-f]{40}$/);
if (g.RELEASE_RECOVERY_PROOF) {
  assert.equal(mode, 'package', 'Release recovery requires package mode');
  assert.equal(g.GITHUB_WORKFLOW_REF, repo + '/.github/workflows/release-resume.yml@refs/heads/main');
  assert.ok(g.RUNNER_TEMP, 'Release recovery requires the Actions runner temporary directory');
  const proofPath = realpathSync(g.RELEASE_RECOVERY_PROOF);
  assert.equal(dirname(proofPath), realpathSync(g.RUNNER_TEMP), 'Recovery proof must be in the runner temporary directory');
  const proof = JSON.parse(readFileSync(proofPath, 'utf8'));
  assert.equal(proof.commit, commit, 'Recovery proof is for a different release commit');
  assert.equal(proof.workflowSha, g.GITHUB_SHA, 'Recovery proof is for a different workflow checkout');
  assert.equal(proof.manifestSha, sha256(manifest), 'Recovery proof is for different artifacts');
  assert.equal(proof.version, version, 'Recovery proof is for a different version');
  assert.match(String(proof.runId), /^[1-9]\d*$/, 'Recovery proof has no approved run identifier');
} else {
  assert.equal(g.GITHUB_SHA, commit);
  assert.equal(sha256(manifest), g.MANIFEST_SHA, 'Vercel manifest differs from the approved candidate');
  assert.equal(mode, g.RELEASE_MODE, 'Vercel mode differs from the approved workflow mode');
}
assert.match(g.VERCEL_PROJECT_ID, /^prj_[A-Za-z0-9]+$/);
assert.match(g.VERCEL_TEAM_ID, /^team_[A-Za-z0-9]+$/);
assert.ok(g.VERCEL_TOKEN);
assert.ok(g.GH_TOKEN);

function report(message) {
  console.log(message);
  if (g.GITHUB_STEP_SUMMARY) appendFileSync(g.GITHUB_STEP_SUMMARY, '- ' + message + '\n');
}

function vercelUrl(route, parameters = {}) {
  const url = new URL(route, 'https://api.vercel.com');
  url.search = new URLSearchParams({ teamId: g.VERCEL_TEAM_ID, ...parameters });
  return url;
}

const vercelHeaders = { Authorization: 'Bearer ' + g.VERCEL_TOKEN };

function readJson(url, headers = {}) {
  return retryReleaseRead(
    timeoutMs => fetchReleaseJson(url, { headers, timeoutMs }),
    'Read from ' + new URL(url).hostname,
  );
}

function getDeployment(identifier) {
  return readJson(vercelUrl('/v13/deployments/' + identifier), vercelHeaders);
}

function readGitHub(path) {
  return readJson('https://api.github.com/repos/' + repo + path, { Authorization: 'Bearer ' + g.GH_TOKEN });
}

async function verifyCurrentMain() {
  const ref = await readGitHub('/git/ref/heads/main');
  assert.equal(ref.object.sha, g.GITHUB_SHA, 'Main advanced before Vercel publication');
}

async function verifyGitHubPublication() {
  const tag = 'v' + version;
  const [ref, release] = await Promise.all([readGitHub('/git/ref/tags/' + tag), readGitHub('/releases/tags/' + tag)]);
  const target = ref.object.type === 'tag' ? (await readGitHub('/git/tags/' + ref.object.sha)).object : ref.object;
  assert.equal(target.type, 'commit', 'GitHub Release tag must point to a commit');
  assert.equal(target.sha, commit, 'GitHub Release tag points to another commit');
  verifyGitHubRelease(release, approved, sha256(manifest), product);
}

const transientStatuses = new Set([408, 425, 429]);
const isNetworkError = error => error?.name === 'TimeoutError' ||
  (error instanceof TypeError && typeof error.cause?.code === 'string' &&
    /^(?:ECONN|EAI_|ENET|ETIMEDOUT|UND_ERR)/.test(error.cause.code));

function loadSite(url, headers) {
  return retryReleaseRead(async timeoutMs => {
    try {
      const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      if (response.status === 404) return null;
      if (transientStatuses.has(response.status) || response.status >= 500) {
        throw new TemporaryReleaseReadError('Temporary site HTTP ' + response.status);
      }
      if (!response.ok) throw new Error('Protected site verification HTTP ' + response.status);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (isNetworkError(error)) throw new TemporaryReleaseReadError('Temporary site transport failure');
      throw error;
    }
  }, 'Expected site content', { waitForVisibility: true, budgetMs: 90_000 });
}

async function verifySite(hostname, protectedDeployment) {
  assert.match(hostname, /^[a-z0-9-]+\.vercel\.app$/);
  const origin = 'https://' + hostname;
  const headers = { 'Cache-Control': 'no-cache' };
  if (protectedDeployment && g.VERCEL_AUTOMATION_BYPASS_SECRET) {
    headers['x-vercel-protection-bypass'] = g.VERCEL_AUTOMATION_BYPASS_SECRET;
  }
  const manifestAddress = origin + '/release.json?sha=' + commit;
  const rawManifest = await loadSite(manifestAddress, headers);
  assert.equal(sha256(rawManifest), productHash, 'Product manifest differs from approved artifact');
  const manifest = JSON.parse(rawManifest);
  assert.equal(manifest.version, version);
  assert.equal(manifest.commit, commit);
  const loadText = async path => (await loadSite(origin + path, headers)).toString('utf8');
  const [html, releaseNotes, changelog, catalogue] = await Promise.all([
    loadText('/'), loadText('/release-notes.md'), loadText('/changelog/'), loadText('/rules/'),
  ]);
  verifySiteContent(manifest, { home: html, releaseNotes, changelog, catalogue });
  assert.ok(html.includes('mcp-lint@' + version), 'Site install command is out of sync');
  const bundle = html.match(/<script\b[^>]*\bsrc="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(bundle, 'Demonstrator entry bundle was not found');
  await loadSite(origin + bundle, headers);
}

function waitForApprovedVersion(url, description, check) {
  const expected = version.split('.').map(BigInt);
  return retryReleaseRead(async timeoutMs => {
    const metadata = await fetchReleaseJson(url, { timeoutMs, allowMissing: true });
    if (!metadata) return null;
    const observed = check(metadata);
    assert.match(observed, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, description + ' returned an unsupported version');
    const parts = observed.split('.').map(BigInt);
    const difference = parts.findIndex((part, index) => part !== expected[index]);
    if (difference === -1) return metadata;
    if (parts[difference] < expected[difference]) return null;
    throw new Error(description + ' already points to a newer release');
  }, description + ' release visibility', { waitForVisibility: true, budgetMs: 180_000 });
}

async function publicationVisible() {
  const [published, registry] = await Promise.all([
    waitForApprovedVersion('https://registry.npmjs.org/mcp-lint/latest', 'npm latest', metadata => {
      assert.equal(metadata.name, 'mcp-lint');
      return metadata.version;
    }),
    waitForApprovedVersion('https://registry.modelcontextprotocol.io/v0.1/servers/' +
      encodeURIComponent(packageName) + '/versions/latest', 'MCP Registry latest', metadata => {
      assert.equal(metadata.server.name, packageName);
      return metadata.server.version;
    }),
    mode === 'package' ? verifyGitHubPublication() : undefined,
  ]);
  assert.equal(published.dist.integrity, integrity, 'npm latest does not match the approved tarball');
  assert.equal(registry._meta?.['io.modelcontextprotocol.registry/official']?.status,
    'active', 'MCP Registry latest entry is not active');
  assert.ok(registry.server.packages?.some(item => item.registryType === 'npm' &&
    item.identifier === 'mcp-lint' && item.version === version), 'Registry package does not match the approved release');
  verifyPublishedMetadata(product, published, registry, approvedServer);
}

async function approvedDeployment(timeoutMs) {
  const url = vercelUrl('/v7/deployments', {
    projectId: g.VERCEL_PROJECT_ID, target: 'production', limit: '100',
  });
  const list = await fetchReleaseJson(url, { headers: vercelHeaders, timeoutMs });
  const matching = list.deployments.filter((item) => item.target === 'production' &&
    item.meta?.mcpLintReleaseSha === commit && item.meta?.mcpLintManifest === productHash);
  assert.ok(matching.length <= 1, 'Multiple deployments carry the same approved artifact');
  if (!matching.length && list.pagination?.next) {
    throw new Error('Cannot prove previous staged deployment is absent');
  }
  return matching[0];
}

function readyDeployment() {
  return retryReleaseRead(async timeoutMs => {
    const deployment = await approvedDeployment(timeoutMs);
    const state = deployment?.readyState ?? deployment?.state;
    if (state === 'READY') return deployment;
    if (deployment && !['BUILDING', 'INITIALIZING', 'QUEUED'].includes(state)) {
      throw new Error('Vercel rejected or canceled the approved deployment, or returned an unsupported state');
    }
    return null;
  }, 'Approved Vercel deployment readiness', { waitForVisibility: true, budgetMs: 240_000 });
}

function cliFailure(error) {
  // Classify known outcomes without logging stdout, stderr, the command or environment.
  const details = String(error?.stderr ?? '') + '\n' + String(error?.stdout ?? '');
  if (error?.code === 'ETIMEDOUT') return 'CLI timed out';
  if (error?.code === 'ENOENT') return 'Vercel CLI launcher was not found';
  if (/npm (?:err!|error)\s+code E404/i.test(details)) return 'pinned CLI is unavailable from npm';
  if (/\b401\b|\b403\b|invalid token|not authorized|unauthorized|permission denied|forbidden/i.test(details)) {
    return 'Vercel authorization or access denied';
  }
  if (/\b429\b|rate limit|too many requests/i.test(details)) return 'rate limited';
  if (/could not retrieve project settings|could not find project|not linked|team.*not found/i.test(details)) {
    return 'Vercel project or team linking failed';
  }
  if (/prebuilt output|build output|root directory|unknown option/i.test(details)) return 'Vercel prebuilt configuration rejected';
  if (/\bECONN|\bEAI_AGAIN|\bETIMEDOUT|fetch failed|connection reset|timed out/i.test(details)) return 'transport failure';
  return 'CLI failed without a recognized diagnostic';
}

async function submitStage() {
  const archive = join(directory, 'site-dist.tgz');
  assert.equal(sha256(readFileSync(archive)), hashes['site-dist.tgz']);
  const stageDir = mkdtempSync(join(tmpdir(), 'mcp-lint-stage-'));
  try {
    const output = join(stageDir, '.vercel', 'output');
    const staticDir = join(output, 'static');
    mkdirSync(staticDir, { recursive: true });
    execFileSync('tar', ['-xzf', archive, '-C', staticDir], { stdio: 'ignore', timeout: 20000 });
    assert.equal(sha256(readFileSync(join(staticDir, 'release.json'))), productHash);
    writeFileSync(join(output, 'config.json'), '{"version":3}');
    writeFileSync(join(stageDir, '.vercel', 'project.json'),
      JSON.stringify({ orgId: g.VERCEL_TEAM_ID, projectId: g.VERCEL_PROJECT_ID }));
    const args = ['--yes', '--package=vercel@55.0.0', 'vercel', 'deploy', '--prebuilt', '--prod',
      '--skip-domain', '--yes', '--project', g.VERCEL_PROJECT_ID,
      '-m', 'mcpLintReleaseSha=' + commit, '-m', 'mcpLintManifest=' + productHash];
    const options = {
      cwd: stageDir, stdio: ['ignore', 'pipe', 'pipe'], timeout: 180000,
      env: {
        PATH: g.PATH, HOME: g.HOME, CI: 'true', NO_COLOR: '1',
        VERCEL_ORG_ID: g.VERCEL_TEAM_ID, VERCEL_PROJECT_ID: g.VERCEL_PROJECT_ID,
        VERCEL_TOKEN: g.VERCEL_TOKEN, VERCEL_TELEMETRY_DISABLED: '1',
      },
    };
    try {
      execFileSync('npx', [...args, '--dry', '--format=json'], options);
    } catch (error) {
      throw new Error('Vercel prebuilt dry run failed before submission: ' + cliFailure(error));
    }
    await verifyCurrentMain();
    // Reconcile again after the dry run before making the only submission of this invocation.
    const existing = await retryReleaseRead(approvedDeployment, 'Read approved Vercel deployments');
    if (existing) return undefined;
    try {
      execFileSync('npx', [...args, '--no-wait'], options);
      return undefined;
    } catch (error) {
      // The request can succeed server-side even if the CLI failed locally.
      const failure = cliFailure(error);
      report('Vercel stage returned ' + failure + '; reconciling deployment state without submitting again.');
      return failure;
    }
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
  }
}

await verifyCurrentMain();
await publicationVisible();
let failure;
if (stage === 'stage' && g.VERCEL_STAGE_RESUME_ONLY !== 'true') {
  const existing = await retryReleaseRead(approvedDeployment, 'Read approved Vercel deployments');
  if (!existing) failure = await submitStage();
}
let matched;
try {
  matched = await readyDeployment();
} catch (error) {
  if (failure) throw new Error('Unable to confirm the staged Vercel deployment after ' + failure + '.', { cause: error });
  throw error;
}
const id = matched.uid ?? matched.id;
assert.match(id, /^dpl_[A-Za-z0-9]+$/);
const candidate = await getDeployment(id);
assert.equal(candidate.id, id);
assert.equal(candidate.readyState ?? candidate.state, 'READY');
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
  let shouldPromote = prior.id !== candidate.id;
  if (shouldPromote) {
    await verifySite(candidate.url, true);
    await publicationVisible();
    const [active] = await Promise.all([getDeployment(productionHost), verifyCurrentMain()]);
    assert.equal(active.projectId ?? active.project?.id, g.VERCEL_PROJECT_ID);
    assert.ok([prior.id, candidate.id].includes(active.id), 'Vercel production changed before promotion');
    shouldPromote = active.id !== candidate.id;
  }
  if (shouldPromote) {
    try {
      const response = await fetch(vercelUrl('/v10/projects/' + g.VERCEL_PROJECT_ID + '/promote/' + candidate.id), {
        method: 'POST', headers: { ...vercelHeaders, 'Content-Type': 'application/json' }, body: '{}',
        redirect: 'error', signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        if (transientStatuses.has(response.status) || response.status === 409 || response.status >= 500) {
          report('Vercel promotion response was uncertain; checking the production alias without repeating promotion.');
        } else {
          throw new Error('Vercel promotion HTTP ' + response.status);
        }
      }
    } catch (error) {
      if (!isNetworkError(error)) throw error;
      report('Vercel promotion transport was uncertain; checking the production alias without repeating promotion.');
    }
  }
  const current = await retryReleaseRead(async timeoutMs => {
    const current = await fetchReleaseJson(vercelUrl('/v13/deployments/' + productionHost),
      { headers: vercelHeaders, timeoutMs });
    if (current.id === candidate.id) return current;
    assert.equal(current.id, prior.id, 'A different deployment became production during promotion');
    return null;
  }, 'Vercel production alias propagation', { waitForVisibility: true, budgetMs: 180_000 });
  await verifySite(productionHost, false);
  report('Vercel production ' + current.id + ' points to ' + commit + ' with npm ' + version);
}
