import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import {
  buildManifest, notes, readLatestGitHubRelease, renderReleaseLimitations, syncOutput, syncReadme, verifyBuild,
  verifyPublished, verifyReleaseLimitations,
} from '../scripts/product-sync.mjs';

const changelog = `## [Unreleased]

## [2.0.0] — 2026-12-02

### Breaking

- Require an estimate for actions with configured cost limits.

### Breaking Changes

* Preserve the classification of an explicit model action.

### Fixed

- Retain the structured denial reason.

## [1.4.0] — 2026-12-01

### Fixed

- Preserve the existing release history.
`;

const integrity = 'sha512-' + Buffer.alloc(64).toString('base64');
const releaseSection = version =>
  `<section class="reference-section changelog-release" id="v${version}"><header><h2>v${version}</h2></header></section>`;

const rules = [{ id: 'example', severity: 'warning', clients: ['openai', 'claude'] }];
const catalogue = `<li class="rule-entry" data-rule-entry data-severity="warning" data-clients="openai, claude">
  <details id="rule-example"><summary>
    <span class="rule-entry-id"><code>example</code><span>Checks a schema.</span></span>
    <span class="rule-severity rule-severity--warning">warning</span>
  </summary></details></li>`;

it('keeps the previous manifest shape when the selected release has no breaking notes', () => {
  expect(notes(changelog, '1.4.0')).toEqual({
    added: [], changed: [], fixed: ['Preserve the existing release history.'], removed: [], limitations: [],
  });
});

it('retains reviewed capability limits even if release facts omit them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mcp-lint-limitations-'));
  try {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    git('init', '--quiet');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
      '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false',
      'commit', '--quiet', '--allow-empty', '-m', 'Test manifest source');
    const commit = git('rev-parse', 'HEAD');
    const put = (path, value) => writeFileSync(join(root, path), JSON.stringify(value));
    const version = '2.0.0';
    const name = 'mcp-lint';
    const mcpName = 'io.example/mcp-lint';
    put('package.json', { type: 'module', name, version, mcpName });
    put('package-lock.json', { version, packages: { '': { version } } });
    put('server.json', { name: mcpName, version, packages: [{ registryType: 'npm', identifier: name, version }] });
    writeFileSync(join(root, 'CHANGELOG.md'), changelog);
    mkdirSync(join(root, 'site'));
    put('site/release-capabilities.json', {
      verifiedVersion: '1.4.0',
      capabilities: [{ id: 'check', title: 'Check', text: 'Check schema.', since: '1.4.0' }],
    });
    mkdirSync(join(root, 'dist/rules'), { recursive: true });
    writeFileSync(join(root, 'dist/rules/index.js'), 'export const allRules = [{ id: "example" }];');
    const proof = {
      mode: 'candidate', commit, base_version: '1.4.0',
      unit_tests_passed: true, spec_dev_passed: true, validation_passed: true, release_audit_passed: true,
      unit_tests: 1, spec_cases: 1, prior_catalog: {
        version: '1.4.0', rules: [{ id: 'example', definition: 'a'.repeat(64) }],
      },
    };
    const manifest = await buildManifest(root, proof);
    expect(manifest.github_release_notes_format).toBe('limitations-v1');
    const { limitations } = manifest;
    expect(limitations).toHaveLength(3);
    expect(limitations.join(' ')).toMatch(/supplied records.*finite model.*at most two additions.*authority/s);
    const output = syncOutput(root, manifest, join(root, 'output'));
    for (const path of ['dist/release.json', 'site/public/release.json']) {
      expect(JSON.parse(readFileSync(join(root, path), 'utf8')).limitations).toEqual(limitations);
    }
    expect(readFileSync(join(root, 'site/public/release-notes.md'), 'utf8'))
      .toContain(limitations.map(line => '- ' + line).join('\n'));
    const script = fileURLToPath(new URL('../scripts/release-notes.mjs', import.meta.url));
    const gitHubNotes = execFileSync(process.execPath, [script, version, output], { cwd: root, encoding: 'utf8' });
    expect(gitHubNotes).toContain('- Retain the structured denial reason.');
    expect(gitHubNotes).toContain(renderReleaseLimitations(manifest));
    expect(() => verifyReleaseLimitations(manifest, gitHubNotes)).not.toThrow();
    expect(() => verifyReleaseLimitations(manifest, gitHubNotes.replaceAll('\n', '\r\n'))).not.toThrow();
    for (const drift of [gitHubNotes.replace(limitations[1], 'A different limit.'),
      gitHubNotes.replace('- ' + limitations[1] + '\n', ''), gitHubNotes + '\n' + renderReleaseLimitations(manifest)]) {
      expect(() => verifyReleaseLimitations(manifest, drift)).toThrow('GitHub Release limitations');
    }
    const extra = 'The sample requires a local test fixture.';
    expect((await buildManifest(root, { ...proof, limitations: [limitations[0], extra] })).limitations)
      .toEqual([...limitations, extra]);
    await expect(buildManifest(root, { ...proof, limitations: [' '] })).rejects.toThrow('non-empty strings');
    await expect(buildManifest(root, { ...proof, limitations: ['First line\nSecond line'] })).rejects.toThrow('line breaks');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('verifies the build against the manifest, README, homepage, notes and rule catalogue', () => {
  const root = mkdtempSync(join(tmpdir(), 'mcp-lint-product-sync-'));
  try {
    const changes = notes(changelog, '2.0.0');
    expect(changes.breaking).toEqual([
      'Require an estimate for actions with configured cost limits.',
      'Preserve the classification of an explicit model action.',
    ]);
    expect(changes.fixed).toEqual(['Retain the structured denial reason.']);
    const manifest = {
      version: '2.0.0', commit: 'a'.repeat(40), install: 'npx mcp-lint@2.0.0',
      features: [{ id: 'check', title: 'Checks & repairs', text: 'Checks <schema> & outputs.' }],
      limitations: [], changes, rules,
    };
    const output = syncOutput(root, manifest, join(root, 'output'));
    expect(JSON.parse(readFileSync(output, 'utf8')).changes.breaking).toEqual(changes.breaking);
    writeFileSync(join(root, 'README.md'), '## Installation\n');
    syncReadme(root, manifest);
    cpSync(join(root, 'site/public'), join(root, 'site/dist'), { recursive: true });
    const home = join(root, 'site/dist/index.html');
    const card = '<article class="capability"><div><h3>Checks &amp; repairs</h3><p>Checks &lt;schema&gt; &amp; outputs.</p></div></article>';
    const homepage = '<h1>MCP-Lint 2.0.0</h1>' + card;
    writeFileSync(home, homepage);
    mkdirSync(join(root, 'site/dist/rules'));
    mkdirSync(join(root, 'site/dist/changelog'));
    const changelogPath = join(root, 'site/dist/changelog/index.html');
    const releaseHistory = releaseSection('2.0.0') + releaseSection('1.4.0');
    writeFileSync(changelogPath, releaseHistory);
    const cataloguePath = join(root, 'site/dist/rules/index.html');
    writeFileSync(cataloguePath, catalogue);
    const markdown = join(root, 'site/dist/release-notes.md');
    const generated = readFileSync(markdown, 'utf8');
    expect(generated).toContain('## Breaking changes\n\n- ' + changes.breaking.join('\n- '));
    expect(verifyBuild(root, manifest).version).toBe(manifest.version);
    for (const drift of [
      '<h1>MCP-Lint 2.0.0</h1>',
      homepage + card.replace('Checks &amp; repairs', 'Unverified feature'),
      homepage.replace('Checks &lt;schema&gt; &amp; outputs.', 'Advertises a different capability.'),
    ]) {
      writeFileSync(home, drift);
      expect(() => verifyBuild(root, manifest)).toThrow('możliwości strony głównej');
    }
    writeFileSync(home, homepage);
    writeFileSync(changelogPath, releaseHistory + releaseSection('3.0.0'));
    expect(() => verifyBuild(root, manifest)).toThrow('wersji changelogu');
    writeFileSync(changelogPath, releaseHistory);
    writeFileSync(cataloguePath, '<h1>Rules</h1>');
    expect(() => verifyBuild(root, manifest)).toThrow('katalogu reguł');
    writeFileSync(cataloguePath, catalogue);
    const readme = join(root, 'README.md');
    const original = readFileSync(readme, 'utf8');
    const drift = original.replace('**MCP-Lint 2.0.0**', '**MCP-Lint 1.0.0**');
    writeFileSync(readme, drift);
    expect(() => verifyBuild(root, manifest)).toThrow('Rozjazd README');
    writeFileSync(readme, original);
    const breaking = changes.breaking.map(note => '- ' + note);
    const variants = [
      generated + '\n- Supports an unverified feature.\n',
      generated.replace(breaking[0], '- Undeclared change.\n' + breaking[0]),
      generated.replace(breaking.join('\n'), [...breaking].reverse().join('\n')),
      generated.replace(breaking[0] + '\n', ''),
      generated.replace('## Breaking changes', '## Other notes'),
    ];
    for (const variant of variants) {
      writeFileSync(markdown, variant);
      expect(() => verifyBuild(root, manifest)).toThrow('Rozjazd notatek wydania');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('checks the current release pointers, homepage capabilities, README and rule catalogue', () => {
  const root = mkdtempSync(join(tmpdir(), 'mcp-lint-published-readme-'));
  try {
    const manifest = { version: '2.0.0', commit: 'a'.repeat(40), name: 'mcp-lint', registryName: 'io.example/mcp-lint',
      install: 'npx mcp-lint@2.0.0', features: [{ title: 'Checks', text: 'Checks a schema.' }],
      description: 'Checks tool schemas across clients.', limitations: ['Requires a model.'], rules };
    const approvedServer = {
      name: manifest.registryName, version: manifest.version, description: 'Lint tool schemas.',
      websiteUrl: 'https://example.test/', repository: { url: 'https://example.test/repo' },
      packages: [{ registryType: 'npm', identifier: manifest.name, version: manifest.version,
        transport: { type: 'stdio' }, packageArguments: [{ type: 'positional', value: 'serve' }] }],
    };
    const readmePath = join(root, 'README.md');
    writeFileSync(readmePath, '## Installation\n');
    syncReadme(root, manifest);
    const readme = readFileSync(readmePath, 'utf8');
    const home = '<article class="capability"><div><h3>Checks</h3><p>Checks a schema.</p></div></article>';
    syncOutput(root, manifest, join(root, 'output'));
    const releaseNotes = readFileSync(join(root, 'site/public/release-notes.md'), 'utf8');
    const history = releaseSection('2.0.0') + releaseSection('1.4.0');
    const channels = {
      npm: { name: manifest.name, version: manifest.version, description: manifest.description, dist: { integrity } },
      registry: {
        server: structuredClone(approvedServer),
        _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active' } },
      },
      github: { tag_name: 'v2.0.0', draft: false, prerelease: false },
      tagSha: manifest.commit,
      website: manifest,
      home,
      releaseNotes,
      changelog: history,
      catalogue,
      readme,
    };
    expect(verifyPublished(manifest, channels, integrity).version).toBe(manifest.version);
    expect(verifyPublished(manifest, channels, integrity, approvedServer).version).toBe(manifest.version);
    const wrongNpm = { ...channels, npm: { ...channels.npm, description: 'Previous description.' } };
    expect(() => verifyPublished(manifest, wrongNpm, integrity, approvedServer)).toThrow('npm description');
    for (const [serverChanges, error] of [
      [{ description: 'Previous description.' }, 'Registry description'],
      [{ websiteUrl: 'https://other.example.test/' }, 'Registry website'],
      [{ repository: { url: 'https://other.example.test/repo' } }, 'Registry repository'],
      [{ packages: [{ ...approvedServer.packages[0], transport: { type: 'streamable-http' } }] }, 'Registry transport'],
      [{ packages: [{ ...approvedServer.packages[0], packageArguments: [] }] }, 'Registry startup arguments'],
    ]) {
      const wrongRegistry = { ...channels.registry, server: { ...channels.registry.server, ...serverChanges } };
      expect(() => verifyPublished(manifest, { ...channels, registry: wrongRegistry }, integrity, approvedServer)).toThrow(error);
    }
    const previousCandidate = { ...manifest, evidence: { kind: 'verified-candidate' } };
    expect(verifyPublished(previousCandidate, { ...channels, website: previousCandidate }, integrity).version)
      .toBe(manifest.version);
    const verifiedCandidate = { ...previousCandidate, github_release_notes_format: 'limitations-v1' };
    const github = { ...channels.github, body: renderReleaseLimitations(verifiedCandidate) + '\n\nCandidate: fixture' };
    expect(verifyPublished(verifiedCandidate, { ...channels, website: verifiedCandidate, github }, integrity).version)
      .toBe(manifest.version);
    expect(() => verifyPublished(verifiedCandidate, { ...channels, website: verifiedCandidate }, integrity))
      .toThrow('GitHub Release limitations');
    expect(() => verifyPublished({ ...verifiedCandidate, github_release_notes_format: 'unknown' }, channels, integrity))
      .toThrow('Unsupported GitHub release notes format');
    expect(() => verifyPublished(manifest, channels)).toThrow('Approved npm SHA-512');
    const mismatches = [
      [{ npm: { ...channels.npm, dist: { integrity: 'sha512-' + Buffer.alloc(64, 1).toString('base64') } } },
        'npm latest SHA-512'],
      [{ npm: { ...channels.npm, dist: undefined } }, 'npm latest SHA-512'],
      [{ npm: { ...channels.npm, version: '1.4.0' } }, 'npm latest version'],
      [{ npm: { ...channels.npm, name: 'other-package' } }, 'npm latest package'],
      [{ registry: { ...channels.registry, server: { ...channels.registry.server, version: '1.4.0' } } },
        'MCP Registry latest version'],
      [{ registry: { ...channels.registry, _meta: {} } }, 'MCP Registry latest status'],
      [{ registry: { ...channels.registry, server: { ...channels.registry.server, packages: [
        { registryType: 'oci', identifier: manifest.name, version: manifest.version },
      ] } } }, 'MCP Registry latest package'],
      [{ github: { ...channels.github, tag_name: 'v1.4.0' } }, 'GitHub latest release version'],
      [{ github: { ...channels.github, prerelease: true } }, 'GitHub Release prerelease'],
      [{ tagSha: 'b'.repeat(40) }, 'GitHub release tag SHA'],
    ];
    for (const [mismatch, error] of mismatches) {
      expect(() => verifyPublished(manifest, { ...channels, ...mismatch }, integrity)).toThrow(error);
    }
    for (const wrongHome of [undefined, '', home + home, home.replace('Checks a schema.', 'Advertises an unverified feature.')]) {
      expect(() => verifyPublished(manifest, { ...channels, home: wrongHome }, integrity))
        .toThrow('możliwości strony głównej');
    }
    for (const wrongNotes of [undefined, releaseNotes.replace('Requires a model.', 'Works without a model.'), releaseNotes + '- Unverified feature\n']) {
      expect(() => verifyPublished(manifest, { ...channels, releaseNotes: wrongNotes }, integrity))
        .toThrow('notatek wydania');
    }
    for (const wrongHistory of [undefined, releaseSection('1.4.0'), history + releaseSection('3.0.0'),
      history + releaseSection('2.0.0'), history.replace('<h2>v1.4.0</h2>', '<h2>v1.4.1</h2>')]) {
      expect(() => verifyPublished(manifest, { ...channels, changelog: wrongHistory }, integrity))
        .toThrow('wersji changelogu');
    }
    for (const badReadme of [readme.replace('Checks a schema.', 'Checks a recorded trace.'), readme + readme,
      'Use `npx mcp-lint@2.0.0`', readme.replace('<!-- mcp-lint-release:end -->', '')]) {
      expect(() => verifyPublished(manifest, { ...channels, readme: badReadme }, integrity)).toThrow('README');
    }
    for (const badCatalogue of ['', catalogue + catalogue, catalogue.replace('openai, claude', 'openai'),
      catalogue.replace('>warning</span>', '>error</span>'), catalogue.replace('rule-example', 'rule-other')]) {
      expect(() => verifyPublished(manifest, { ...channels, catalogue: badCatalogue }, integrity)).toThrow('katalogu reguł');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('rejects a product manifest that is not bound to the approved package before a live read', () => {
  const root = mkdtempSync(join(tmpdir(), 'mcp-lint-approved-manifest-'));
  try {
    const script = fileURLToPath(new URL('../scripts/product-sync.mjs', import.meta.url));
    const productPath = join(root, 'product-release.json');
    const approvedPath = join(root, 'manifest.json');
    const product = { version: '2.0.0', commit: 'a'.repeat(40) };
    const bytes = JSON.stringify(product);
    writeFileSync(productPath, bytes);
    const server = JSON.stringify({ version: product.version });
    writeFileSync(join(root, 'server.json'), server);
    const approved = {
      ...product, mode: 'package', integrity,
      hashes: { 'product-release.json': createHash('sha256').update(bytes).digest('hex'),
        'server.json': createHash('sha256').update(server).digest('hex') },
    };
    const failures = [
      [{ ...approved, version: '1.4.0' }, 'Approved release version'],
      [{ ...approved, commit: 'b'.repeat(40) }, 'Approved release commit'],
      [{ ...approved, mode: 'site' }, 'requires a package release'],
      [{ ...approved, hashes: {} }, 'Approved product manifest SHA-256'],
      [{ ...approved, hashes: { ...approved.hashes, 'server.json': '0'.repeat(64) } }, 'Approved Registry manifest SHA-256'],
      [{ ...approved, integrity: undefined }, 'Approved npm SHA-512'],
    ];
    for (const [invalid, error] of failures) {
      writeFileSync(approvedPath, JSON.stringify(invalid));
      const result = spawnSync(process.execPath, [script, 'verify-live', productPath, approvedPath],
        { cwd: root, encoding: 'utf8', timeout: 5000 });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(error);
    }
    const missing = spawnSync(process.execPath, [script, 'verify-live', productPath],
      { cwd: root, encoding: 'utf8', timeout: 5000 });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('requires product-release.json and the approved manifest.json');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it.each([
  ['release.yml', 'publish'],
  ['release-resume.yml', 'resume'],
])('supplies the approved artifact manifest to the final readback in %s', (workflow, job) => {
  const file = new URL(`../.github/workflows/${workflow}`, import.meta.url);
  const steps = parseYaml(readFileSync(file, 'utf8')).jobs[job].steps;
  const readbacks = steps.filter(step => step.run?.includes('scripts/product-sync.mjs verify-live'));
  expect(readbacks.map(step => step.run.trim())).toEqual([
    'node scripts/product-sync.mjs verify-live "$RUNNER_TEMP/candidate/product-release.json" "$RUNNER_TEMP/candidate/manifest.json"',
  ]);
});

it('waits for the stable GitHub pointer after transient errors and stops on a newer release', async () => {
  const endpoint = 'https://api.github.com/repos/example/mcp-lint/releases/latest';
  const approved = { tag_name: 'v2.0.0', draft: false, prerelease: false };
  const observations = [
    new Response(null, { status: 503 }),
    Response.json({ tag_name: 'v1.4.0' }),
    Response.json(approved),
  ];
  const fetchImpl = async () => observations.shift();
  const options = { fetchImpl, firstDelayMs: 0, maxAttempts: 3 };
  expect(await readLatestGitHubRelease(endpoint, '2.0.0', options)).toEqual(approved);
  expect(observations).toHaveLength(0);

  const newer = [Response.json({ tag_name: 'v2.1.0' }), Response.json(approved)];
  await expect(readLatestGitHubRelease(endpoint, '2.0.0', {
    ...options, fetchImpl: async () => newer.shift(),
  })).rejects.toThrow('already points to a newer release');
  expect(newer).toHaveLength(1);

  let attempts = 0;
  await expect(readLatestGitHubRelease(endpoint, '2.0.0', {
    ...options, fetchImpl: async () => {
      attempts += 1;
      return Response.json({ tag_name: 'v1.4.0' });
    },
  })).rejects.toThrow('read window exhausted');
  expect(attempts).toBe(3);
});
