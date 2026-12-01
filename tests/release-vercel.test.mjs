import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../scripts/release-vercel.mjs', import.meta.url));
const sha256 = data => createHash('sha256').update(data).digest('hex');
const releaseCommit = 'a'.repeat(40);
const workflowSha = 'b'.repeat(40);
const integrity = 'sha512-' + 'A'.repeat(86) + '==';
const directories = [];

function fixture({ ambiguousStage = false, alreadyStaged = false, recovery = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'mcp-lint-vercel-test-'));
  directories.push(directory);
  const path = name => join(directory, name);
  const product = JSON.stringify({ version: '1.1.0', commit: releaseCommit });
  writeFileSync(path('product-release.json'), product);
  mkdirSync(path('site'));
  writeFileSync(path('site/release.json'), product);
  execFileSync('tar', ['-czf', path('site-dist.tgz'), '-C', path('site'), 'release.json']);
  const manifest = JSON.stringify({
    version: '1.1.0', commit: releaseCommit, integrity,
    hashes: {
      'product-release.json': sha256(product),
      'site-dist.tgz': sha256(readFileSync(path('site-dist.tgz'))),
    },
  });
  writeFileSync(path('manifest.json'), manifest);
  writeFileSync(path('events'), '');
  if (alreadyStaged) writeFileSync(path('staged'), '');
  const proof = path('proof.json');
  const proofData = { commit: releaseCommit, workflowSha, manifestSha: sha256(manifest), version: '1.1.0', runId: 1234 };
  if (recovery) writeFileSync(proof, JSON.stringify(proofData));

  const bin = path('bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'npx'), '#!/bin/sh\n'
    + 'test "$VERCEL_TOKEN" = fake-vercel-token || exit 20\n'
    + 'test -z "$GH_TOKEN$VERCEL_AUTOMATION_BYPASS_SECRET" || exit 21\n'
    + 'printf "%s\\n" "$*" >> "$HOME/events"\n'
    + 'case "$*" in *--dry*) exit 0 ;; esac\n'
    + 'touch "$HOME/staged"\n'
    + (ambiguousStage ? 'echo "connection reset fake-vercel-token" >&2\nexit 22\n' : 'exit 0\n'));
  chmodSync(join(bin, 'npx'), 0o700);

  writeFileSync(path('network.mjs'), `
    import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
    const path = name => new URL('./' + name, import.meta.url);
    const packageName = 'io.github.robert19001-cmyk/mcp-lint';
    const original = { id: 'dpl_prior', projectId: 'prj_test' };
    const candidate = {
      id: 'dpl_staged', projectId: 'prj_test', readyState: 'READY',
      target: 'production', url: 'staged.vercel.app',
      meta: { mcpLintReleaseSha: ${JSON.stringify(releaseCommit)}, mcpLintManifest: ${JSON.stringify(sha256(product))} },
    };
    globalThis.fetch = async (address, options) => {
      const url = new URL(address);
      const method = options?.method ?? 'GET';
      appendFileSync(path('events'), method + ' ' + url.hostname + url.pathname + '\\n');
      switch (url.hostname) {
        case 'api.github.com': return Response.json({ object: { sha: process.env.GITHUB_SHA } });
        case 'registry.npmjs.org': return Response.json({
          name: 'mcp-lint', version: '1.1.0', dist: { integrity: ${JSON.stringify(integrity)} }
        });
        case 'registry.modelcontextprotocol.io': return Response.json({
          server: { name: packageName, version: '1.1.0', packages: [
            { registryType: 'npm', identifier: 'mcp-lint', version: '1.1.0' },
          ] },
        });
        case 'api.vercel.com': {
          if (method === 'POST' && url.pathname === '/v10/projects/prj_test/promote/dpl_staged') {
            writeFileSync(path('promoted'), '');
            return new Response(null, { status: 503 });
          }
          if (url.pathname === '/v7/deployments') {
            return Response.json({ deployments: existsSync(path('staged')) ? [candidate] : [] });
          }
          if (url.pathname === '/v13/deployments/dpl_staged') return Response.json(candidate);
          if (url.pathname === '/v13/deployments/mcp-lint-alpha.vercel.app') {
            return Response.json(existsSync(path('promoted')) ? candidate : original);
          }
          break;
        }
        case 'staged.vercel.app':
        case 'mcp-lint-alpha.vercel.app': {
          if (url.pathname === '/release.json') return new Response(${JSON.stringify(product)});
          if (url.pathname === '/assets/index.js') return new Response('console.log("fixture");');
          if (url.pathname === '/') return new Response('mcp-lint@1.1.0 <script src="/assets/index.js"></script>');
          break;
        }
      }
      throw new Error('Unexpected test request');
    };
  `);
  function run(stage, overrides = {}) {
    const result = spawnSync(process.execPath, ['--import', path('network.mjs'), script, directory, stage], {
      encoding: 'utf8',
      timeout: 10_000,
      env: {
        PATH: bin + delimiter + process.env.PATH, HOME: directory, TMPDIR: directory,
        RELEASE_ENABLED: 'true', GITHUB_ACTIONS: 'true',
        GITHUB_REPOSITORY: 'robert19001-cmyk/mcp-lint', GITHUB_REF: 'refs/heads/main',
        GITHUB_SHA: recovery ? workflowSha : releaseCommit,
        ...(recovery && {
          RELEASE_RECOVERY_PROOF: proof, RUNNER_TEMP: directory,
          GITHUB_WORKFLOW_REF: 'robert19001-cmyk/mcp-lint/.github/workflows/release-resume.yml@refs/heads/main',
        }),
        GITHUB_OUTPUT: path('output'), GH_TOKEN: 'fake-github-token',
        VERCEL_PROJECT_ID: 'prj_test', VERCEL_TEAM_ID: 'team_test',
        VERCEL_TOKEN: 'fake-vercel-token', VERCEL_AUTOMATION_BYPASS_SECRET: 'fake-bypass-token',
        PRIOR_DEPLOYMENT: 'dpl_prior', EXPECTED_DEPLOYMENT: 'dpl_staged',
        ...overrides,
      },
    });
    if (result.error) throw result.error;
    return result;
  }
  return { path, proofData, run, events: () => readFileSync(path('events'), 'utf8').trim().split('\n').filter(Boolean) };
}

afterEach(() => {
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe('Vercel release recovery', () => {
  it('runs a read-only preflight and reconciles an ambiguous CLI outcome after one submission', () => {
    const state = fixture({ ambiguousStage: true });
    const result = state.run('stage');

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('transport failure');
    expect(result.stdout + result.stderr).not.toContain('fake-vercel-token');
    const invocations = state.events().filter(line => line.startsWith('--yes'));
    expect(invocations).toHaveLength(2);
    expect(invocations[0]).toContain('--skip-domain');
    expect(invocations[0]).toContain('--dry');
    expect(invocations[1]).toContain('--no-wait');
    expect(invocations.join('\n')).not.toContain('fake-vercel-token');
    expect(readFileSync(state.path('output'), 'utf8')).toBe('candidate=dpl_staged\nprior=dpl_prior\n');
  });

  it('recovers an older attested artifact without any CLI invocation in read-only mode', () => {
    const state = fixture({ alreadyStaged: true, recovery: true });
    const result = state.run('stage', { VERCEL_STAGE_RESUME_ONLY: 'true' });

    expect(result.status, result.stderr).toBe(0);
    expect(state.events().some(line => line.startsWith('--yes') || line.startsWith('POST'))).toBe(false);
    expect(readFileSync(state.path('output'), 'utf8')).toContain('candidate=dpl_staged');
  });

  it('refuses a recovery proof with a different manifest before any platform request', () => {
    const state = fixture({ alreadyStaged: true, recovery: true });
    writeFileSync(state.path('proof.json'), JSON.stringify({ ...state.proofData, manifestSha: '0'.repeat(64) }));

    const result = state.run('stage');

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Recovery proof is for different artifacts');
    expect(state.events()).toEqual([]);
  });

  it('verifies the production alias without repeating an uncertain promotion', () => {
    const state = fixture({ alreadyStaged: true });
    const first = state.run('promote');
    const second = state.run('promote');

    expect(first.status, first.stderr).toBe(0);
    expect(second.status, second.stderr).toBe(0);
    expect(first.stdout).toContain('promotion response was uncertain');
    expect(second.stdout).toContain('Vercel production dpl_staged');
    expect(state.events().filter(line => line.startsWith('POST '))).toHaveLength(1);
  });
});
