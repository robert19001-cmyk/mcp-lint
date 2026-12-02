import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { syncOutput } from '../scripts/product-sync.mjs';

const script = fileURLToPath(new URL('../scripts/release-vercel.mjs', import.meta.url));
const sha256 = data => createHash('sha256').update(data).digest('hex');
const releaseCommit = 'a'.repeat(40);
const workflowSha = 'b'.repeat(40);
const integrity = 'sha512-' + 'A'.repeat(86) + '==';
const limitation = 'The fixture measures conformance only.';
const directories = [];

function fixture({ ambiguousStage = false, alreadyStaged = false, recovery = false, mode = 'package' } = {}) {
  const candidateCommit = mode === 'site-only' ? 'd'.repeat(40) : releaseCommit;
  const directory = mkdtempSync(join(tmpdir(), 'mcp-lint-vercel-test-'));
  directories.push(directory);
  const path = name => join(directory, name);
  syncOutput(directory, {
    version: '1.1.0', commit: candidateCommit, install: 'npx mcp-lint@1.1.0', limitations: [limitation],
    evidence: { kind: 'verified-candidate' },
    github_release_notes_format: 'limitations-v1',
    name: 'mcp-lint', description: 'Checks the fixture schema.',
    features: [{ id: 'schema', title: 'Checks', text: 'Checks the fixture.' }],
    rules: [{ id: 'example', severity: 'warning', clients: ['openai'] }],
  }, directory);
  const product = readFileSync(path('product-release.json'), 'utf8');
  const server = {
    name: 'io.github.robert19001-cmyk/mcp-lint', version: '1.1.0', description: 'Checks the fixture schema.',
    websiteUrl: 'https://mcp-lint-alpha.vercel.app/', repository: { url: 'https://github.com/robert19001-cmyk/mcp-lint' },
    packages: [{ registryType: 'npm', identifier: 'mcp-lint', version: '1.1.0', transport: { type: 'stdio' },
      packageArguments: [{ type: 'positional', value: 'serve' }] }],
  };
  const serverBytes = JSON.stringify(server);
  writeFileSync(path('server.json'), serverBytes);
  const releaseNotes = readFileSync(path('site/public/release-notes.md'), 'utf8');
  writeFileSync(path('site/release.json'), product);
  execFileSync('tar', ['-czf', path('site-dist.tgz'), '-C', path('site'), 'release.json']);
  const manifest = JSON.stringify({
    version: '1.1.0', commit: candidateCommit, integrity, mode,
    hashes: {
      'product-release.json': sha256(product),
      'server.json': sha256(serverBytes),
      'site-dist.tgz': sha256(readFileSync(path('site-dist.tgz'))),
    },
  });
  writeFileSync(path('manifest.json'), manifest);
  writeFileSync(path('events'), '');
  if (alreadyStaged) writeFileSync(path('staged'), '');
  const proof = path('proof.json');
  const proofData = { commit: candidateCommit, workflowSha, manifestSha: sha256(manifest), version: '1.1.0', runId: 1234 };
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
    const approvedServer = ${serverBytes};
    const original = { id: 'dpl_prior', projectId: 'prj_test' };
    const candidate = {
      id: 'dpl_staged', projectId: 'prj_test', readyState: 'READY',
      target: 'production', url: 'staged.vercel.app',
      meta: { mcpLintReleaseSha: ${JSON.stringify(candidateCommit)}, mcpLintManifest: ${JSON.stringify(sha256(product))} },
    };
    let registryReads = 0;
    let githubReleaseReads = 0;
    let githubTagReads = 0;
    let aliasReads = 0;
    globalThis.fetch = async (address, options) => {
      const url = new URL(address);
      const method = options?.method ?? 'GET';
      appendFileSync(path('events'), method + ' ' + url.hostname + url.pathname + '\\n');
      switch (url.hostname) {
        case 'api.github.com': {
          if (url.pathname.endsWith('/git/ref/heads/main')) return Response.json({ object: { sha: process.env.GITHUB_SHA } });
          const commit = ${JSON.stringify(releaseCommit)};
          const tagSha = 'c'.repeat(40);
          if (url.pathname.endsWith('/git/ref/tags/v1.1.0')) return Response.json({ object: { type: 'tag', sha: tagSha } });
          if (url.pathname.endsWith('/git/tags/' + tagSha)) {
            githubTagReads += 1;
            const sha = githubTagReads >= 2 && process.env.FIXTURE_GITHUB_DRIFT === 'tag' ? '0'.repeat(40) : commit;
            return Response.json({ object: { type: 'commit', sha } });
          }
          if (url.pathname.endsWith('/releases/tags/v1.1.0')) {
            githubReleaseReads += 1;
            const drift = githubReleaseReads >= 2 ? process.env.FIXTURE_GITHUB_DRIFT : undefined;
            const provenance = 'Candidate: ' + commit + ' (' + ${JSON.stringify(integrity)} + ')';
            const body = drift === 'notes' ? provenance : '## Limitations\\n\\n- ' + ${JSON.stringify(limitation)} + '\\n\\n' + provenance;
            const digest = drift === 'manifest' ? 'sha256:' + '0'.repeat(64) : ${JSON.stringify('sha256:' + sha256(manifest))};
            return Response.json({ tag_name: 'v1.1.0', draft: false, prerelease: false, body,
              assets: [{ name: 'manifest.json', digest }] });
          }
          break;
        }
        case 'registry.npmjs.org': return Response.json({
          name: 'mcp-lint', version: '1.1.0', description: 'Checks the fixture schema.',
          dist: { integrity: ${JSON.stringify(integrity)} }
        });
        case 'registry.modelcontextprotocol.io': {
          registryReads += 1;
          const changeAt = Number(process.env.FIXTURE_REGISTRY_CHANGE_AT ?? Infinity);
          const status = registryReads >= changeAt ? process.env.FIXTURE_REGISTRY_STATUS : 'active';
          const server = structuredClone(approvedServer);
          if (process.env.FIXTURE_REGISTRY_ARGS_DRIFT === 'true' && registryReads >= 2) {
            server.packages[0].packageArguments = [];
          }
          return Response.json({
            server,
            _meta: { 'io.modelcontextprotocol.registry/official': { status } },
          });
        }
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
            aliasReads += 1;
            if (aliasReads >= 2 && process.env.FIXTURE_ALIAS_CHANGED) {
              const next = process.env.FIXTURE_ALIAS_CHANGED;
              return Response.json(next === 'candidate' ? candidate : { ...original, id: 'dpl_unrelated' });
            }
            return Response.json(existsSync(path('promoted')) ? candidate : original);
          }
          break;
        }
        case 'staged.vercel.app':
        case 'mcp-lint-alpha.vercel.app': {
          if (url.pathname === '/release.json') return new Response(${JSON.stringify(product)});
          if (url.pathname === '/assets/index.js') return new Response('console.log("fixture");');
          if (url.pathname === '/') return new Response('mcp-lint@1.1.0 <script src="/assets/index.js"></script>'
            + '<article class="capability"><h3>Checks</h3><p>Checks the fixture.</p></article>');
          if (url.pathname === '/release-notes.md') {
            const notes = ${JSON.stringify(releaseNotes)};
            return new Response(process.env.FIXTURE_NOTES_DRIFT === 'true' ? notes + 'Unverified claim.' : notes);
          }
          if (url.pathname === '/changelog/') return new Response(
            '<section class="reference-section changelog-release" id="v1.1.0"><header><h2>v1.1.0</h2></header></section>');
          if (url.pathname === '/rules/') return new Response(
            '<li data-rule-entry data-severity="warning" data-clients="openai"><details id="rule-example">'
            + '<summary><span class="rule-entry-id"><code>example</code></span>'
            + '<span class="rule-severity rule-severity--warning">warning</span></summary></details></li>');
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
        GITHUB_SHA: recovery ? workflowSha : candidateCommit,
        MANIFEST_SHA: sha256(manifest), RELEASE_MODE: mode,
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

  it('refuses to promote an attested deployment with different notes in either workflow', () => {
    for (const recovery of [false, true]) {
      const state = fixture({ alreadyStaged: true, recovery });
      const result = state.run('promote', { FIXTURE_NOTES_DRIFT: 'true' });

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Rozjazd notatek wydania');
      expect(state.events().some(line => line.startsWith('POST '))).toBe(false);
    }
  });

  it('refuses to stage a website when the Registry entry is inactive or its status is absent', () => {
    for (const status of ['deprecated', undefined]) {
      const state = fixture();
      const result = state.run('stage', {
        FIXTURE_REGISTRY_CHANGE_AT: '1', ...(status && { FIXTURE_REGISTRY_STATUS: status }),
      });

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('MCP Registry latest entry is not active');
      expect(state.events().some(line => line.startsWith('--yes') || line.startsWith('POST '))).toBe(false);
    }
  });

  it('rechecks Registry after preview validation and before promotion in either workflow', () => {
    for (const recovery of [false, true]) {
      const state = fixture({ alreadyStaged: true, recovery });
      const result = state.run('promote', {
        FIXTURE_REGISTRY_CHANGE_AT: '2', FIXTURE_REGISTRY_STATUS: 'deprecated',
      });

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('MCP Registry latest entry is not active');
      const events = state.events();
      const registry = events.filter(line => line.startsWith('GET registry.modelcontextprotocol.io'));
      expect(registry).toHaveLength(2);
      expect(events.lastIndexOf(registry[1])).toBeGreaterThan(events.indexOf('GET staged.vercel.app/assets/index.js'));
      expect(events.some(line => line.startsWith('POST '))).toBe(false);
    }
  });

  it('stops promotion when a different deployment took over the alias during preview verification', () => {
    for (const recovery of [false, true]) {
      const state = fixture({ alreadyStaged: true, recovery });
      const result = state.run('promote', { FIXTURE_ALIAS_CHANGED: 'unrelated' });

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Vercel production changed before promotion');
      expect(state.events().some(line => line.startsWith('POST '))).toBe(false);
    }
  });

  it('refuses to promote a matching version whose Registry startup arguments drifted', () => {
    for (const recovery of [false, true]) {
      const state = fixture({ alreadyStaged: true, recovery });
      const result = state.run('promote', { FIXTURE_REGISTRY_ARGS_DRIFT: 'true' });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Registry startup arguments differ');
      expect(state.events().some(line => line.startsWith('POST '))).toBe(false);
    }
  });

  it('rejects altered approved Registry bytes before any platform read', () => {
    const state = fixture();
    writeFileSync(state.path('server.json'), '{}');
    const result = state.run('stage');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Approved Registry manifest SHA-256');
    expect(state.events()).toEqual([]);
  });

  it.each([['notes', 'GitHub Release limitations'], ['manifest', 'GitHub Release manifest digest'],
    ['tag', 'GitHub Release tag points to another commit']])(
    'blocks promotion when the GitHub %s change during preview verification', (changed, error) => {
      for (const recovery of [false, true]) {
        const state = fixture({ alreadyStaged: true, recovery });
        const result = state.run('promote', { FIXTURE_GITHUB_DRIFT: changed });
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(error);
        expect(state.events().filter(line => line.endsWith('/releases/tags/v1.1.0'))).toHaveLength(2);
        expect(state.events().some(line => line.startsWith('POST '))).toBe(false);
      }
    },
  );

  it('uses the existing publication proof in site-only mode without comparing the website commit to the release tag', () => {
    const state = fixture({ alreadyStaged: true, mode: 'site-only' });
    const result = state.run('promote');
    expect(result.status, result.stderr).toBe(0);
    const events = state.events();
    expect(events.filter(line => line.startsWith('GET registry.npmjs.org/'))).toHaveLength(2);
    expect(events.filter(line => line.startsWith('GET registry.modelcontextprotocol.io/'))).toHaveLength(2);
    expect(events.some(line => /\/(?:git\/ref\/tags|git\/tags|releases\/tags)\//.test(line))).toBe(false);
  });

  it('rejects a manifest or mode that differs from the approved workflow before doing any network I/O', () => {
    const state = fixture({ alreadyStaged: true, mode: 'site-only' });
    const cases = [
      [{ MANIFEST_SHA: '0'.repeat(64) }, 'Vercel manifest differs from the approved candidate'],
      [{ RELEASE_MODE: 'package' }, 'Vercel mode differs from the approved workflow mode'],
    ];
    for (const [env, error] of cases) {
      for (const stage of ['stage', 'promote']) {
        const result = state.run(stage, env);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(error);
      }
    }
    expect(state.events()).toEqual([]);
  });

  it('refuses site-only mode during recovery even if the proof names the same manifest', () => {
    const state = fixture({ alreadyStaged: true, recovery: true, mode: 'site-only' });
    const result = state.run('promote');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Release recovery requires package mode');
    expect(state.events()).toEqual([]);
  });

  it('verifies production without promoting again when the candidate became active during preview verification', () => {
    for (const recovery of [false, true]) {
      const state = fixture({ alreadyStaged: true, recovery });
      const result = state.run('promote', { FIXTURE_ALIAS_CHANGED: 'candidate' });
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain('Vercel production dpl_staged');
      expect(state.events().some(line => line.startsWith('POST '))).toBe(false);
      expect(state.events()).toContain('GET mcp-lint-alpha.vercel.app/release.json');
    }
  });
});
