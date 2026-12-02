import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fetchReleaseJson, retryReleaseRead } from './release-retry.mjs';

const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const oid = /^[0-9a-f]{40}$/;
const npmIntegrity = /^sha512-[A-Za-z0-9+/]{86}==$/;
const digest = (input) => createHash('sha256').update(input).digest('hex');
const encode = (value) => JSON.stringify(value, null, 2) + '\n';
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const safePublicText = /\/Users\/|\.tail[\w-]+\.ts\.net|mcp-lint-command-center|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:github_pat_|ghp_|npm_|sk-ant-|xoxb-)[a-zA-Z0-9_-]{15,}/i;
const githubReleaseNotesFormat = 'limitations-v1';
const candidateLimitations = [
  'Recovery assessments apply to the supplied records. Specification conformance alone does not demonstrate recovery by a live agent.',
  'Outcome analysis covers only the supplied finite model and declared observations. A modeled recovery guarantee does not establish the success rate of a live agent. Capability search considers at most two additions and is bounded by its evaluation budget.',
  'Outcome proofs also depend on the declared capabilities and on the application establishing the authority of observations.',
];

function compareVersions(left, right) {
  assert.match(left, semver); assert.match(right, semver);
  const a = left.split('.').map(BigInt), b = right.split('.').map(BigInt);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

function file(root, name, value) {
  const path = resolve(root, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
  return path;
}

export function notes(changelog, version) {
  const headed = changelog.split(/(?=^## \[)/m);
  const section = headed.find((part) => part.split(/\r?\n/, 1)[0].startsWith('## [' + version + ']'));
  assert.ok(section, 'Brak sekcji changelogu dla ' + version);
  const group = { added: [], changed: [], fixed: [], removed: [], limitations: [] };
  let category;
  for (const line of section.split(/\r?\n/).slice(1)) {
    if (line.startsWith('### ')) category = line.slice(4).trim().toLowerCase();
    if (!/^[-*] /.test(line)) continue;
    if (category === 'breaking' || category === 'breaking changes') {
      (group.breaking ??= []).push(line.slice(2));
    } else if (Object.hasOwn(group, category)) {
      group[category].push(line.slice(2));
    }
  }
  return group;
}

export function source(root) {
  const pkg = read(resolve(root, 'package.json'));
  const lock = read(resolve(root, 'package-lock.json'));
  const server = read(resolve(root, 'server.json'));
  assert.match(pkg.version, semver);
  assert.equal(pkg.name, 'mcp-lint');
  assert.equal(server.name, pkg.mcpName);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(server.version, pkg.version);
  const npmPackage = server.packages.find((item) => item.registryType === 'npm' && item.identifier === pkg.name);
  assert.equal(npmPackage?.version, pkg.version);
  const currentCommit = execFileSync('git', ['rev-parse', 'HEAD^{commit}'], { cwd: root, encoding: 'utf8' }).trim();
  assert.match(currentCommit, oid);
  return { pkg, server, currentCommit };
}

function proofFor(proof, commit, version) {
  assert.equal(proof.commit, commit, 'Dowody muszą dotyczyć dokładnie testowanego commita.');
  if (proof.mode === 'reference') {
    assert.deepEqual(proof.public_versions, { npm: version, github: version, registry: version });
    return { kind: 'published-version-reference', checks: proof.checks ?? [] };
  }
  assert.equal(proof.mode, 'candidate');
  assert.match(proof.base_version, semver);
  assert.ok(compareVersions(proof.base_version, version) <= 0);
  for (const flag of ['unit_tests_passed', 'spec_dev_passed', 'validation_passed', 'release_audit_passed']) {
    assert.equal(proof[flag], true, 'Blokada: ' + flag);
  }
  assert.ok(Number.isInteger(proof.unit_tests) && proof.unit_tests > 0);
  assert.ok(Number.isInteger(proof.spec_cases) && proof.spec_cases > 0);
  return { kind: 'verified-candidate', unit_tests: proof.unit_tests, spec_cases: proof.spec_cases,
    real_message_benchmark: proof.real_message_benchmark ?? 'separate assessment',
    model_experiments: proof.model_experiments ?? 'not included in specification conformance' };
}

export function editorialFeatures(root, version, approvedIds = [], verifiedBaseline = version) {
  const editorial = read(resolve(root, 'site/release-capabilities.json'));
  assert.equal(editorial.verifiedVersion, verifiedBaseline, 'Website verifiedVersion must match the published baseline');
  const approved = new Set(approvedIds);
  const features = editorial.capabilities
    .filter(({ since }) => compareVersions(since ?? editorial.verifiedVersion, version) <= 0)
    .map(({ id, title, text, since }) => {
      assert.match(id, /^[a-z0-9-]{1,48}$/);
      assert.ok(typeof title === 'string' && typeof text === 'string');
      if (compareVersions(since ?? editorial.verifiedVersion, editorial.verifiedVersion) > 0) {
        assert.ok(approved.has(id), 'Brak zweryfikowanego dowodu dla deklaracji ' + id);
      }
      return { id, title, text, since: since ?? editorial.verifiedVersion };
    });
  assert.ok(features.length && new Set(features.map(({ id }) => id)).size === features.length);
  assert.ok(!safePublicText.test(encode(features)), 'Opis funkcji zawiera prywatne dane.');
  return features;
}

export async function buildManifest(root, proof, previous = null) {
  const { pkg, server, currentCommit } = source(root);
  const evidence = proofFor(proof, currentCommit, pkg.version);
  const baseline = proof.mode === 'reference' ? pkg.version : proof.base_version;
  if (proof.mode === 'candidate') {
    previous ??= proof.prior_catalog;
    assert.equal(previous?.version, baseline, 'Rule deltas require the actual published baseline');
    assert.ok(Array.isArray(previous?.rules) && previous.rules.length > 0);
    assert.ok(previous.rules.every(({ id, definition }) => typeof id === 'string' && /^[0-9a-f]{64}$/.test(definition)));
  }
  const features = editorialFeatures(root, pkg.version, proof.approved_capabilities, baseline);

  const library = await import(pathToFileURL(resolve(root, 'dist/rules/index.js')).href);
  const rules = library.allRules.map((rule) => ({
    id: rule.id,
    severity: rule.severity ?? rule.defaultSeverity ?? null,
    clients: [...(rule.clients ?? [])].sort(),
    definition: digest(JSON.stringify(rule, (_, value) => typeof value === 'function' ? value.toString() : value)),
  })).sort((a, b) => a.id.localeCompare(b.id));
  assert.ok(rules.length && new Set(rules.map(({ id }) => id)).size === rules.length);
  const old = new Map((previous?.rules ?? []).map((rule) => [rule.id, rule]));
  const current = new Set(rules.map(({ id }) => id));
  const hasBaseline = previous !== null;
  const changes = {
    ...notes(readFileSync(resolve(root, 'CHANGELOG.md'), 'utf8'), pkg.version),
    rules: {
      baseline: previous?.version ?? null,
      added: hasBaseline ? rules.filter(({ id }) => !old.has(id)).map(({ id }) => id) : [],
      changed: rules.filter(({ id, definition }) => old.has(id) && old.get(id).definition !== definition).map(({ id }) => id),
      removed: [...old.keys()].filter((id) => !current.has(id)),
    },
  };
  const declaredLimitations = proof.limitations ?? [];
  assert.ok(Array.isArray(declaredLimitations) &&
    declaredLimitations.every(line => typeof line === 'string' && line.trim() && !/[\r\n]/.test(line)),
    'Release limitations must be a list of non-empty strings without line breaks.');
  const result = {
    schema: 1, version: pkg.version, commit: currentCommit, evidence,
    name: pkg.name, registryName: server.name, description: pkg.description,
    ...(proof.mode === 'candidate' && { github_release_notes_format: githubReleaseNotesFormat }),
    install: `npx mcp-lint@${pkg.version}`, features, changes,
    limitations: proof.mode === 'candidate'
      ? [...new Set([...candidateLimitations, ...declaredLimitations])]
      : proof.limitations ?? ['Specification conformance alone does not demonstrate recovery by a live agent.'],
    rules, rule_catalog_sha256: digest(encode(rules)),
  };
  assert.ok(!safePublicText.test(encode(result)), 'Manifest zawiera wzorzec prywatnych danych.');
  return result;
}

const start = '<!-- mcp-lint-release:start -->';
const end = '<!-- mcp-lint-release:end -->';

function renderReadmeBlock(manifest) {
  return [
    start, '', `**MCP-Lint ${manifest.version}** · \`${manifest.install}\``, '',
    ...manifest.features.map(({ title, text }) => `- **${title}** — ${text}`), '',
    `See [the rule catalog](https://mcp-lint-alpha.vercel.app/rules/) and [the changelog](CHANGELOG.md).`, '', end,
  ].join('\n');
}

function readmeBlockBounds(readme) {
  const first = readme.indexOf(start);
  const last = readme.indexOf(end);
  if (first === -1 && last === -1) return null;
  assert.ok(first >= 0 && last > first && first === readme.lastIndexOf(start) && last === readme.lastIndexOf(end),
    'Nieprawidłowe znaczniki README');
  return [first, last + end.length];
}

function verifyReadmeBlock(readme, manifest, message) {
  const bounds = readmeBlockBounds(readme);
  assert.ok(bounds, message);
  assert.equal(readme.slice(...bounds), renderReadmeBlock(manifest), message);
}

export function syncReadme(root, manifest) {
  const path = resolve(root, 'README.md');
  let readme = readFileSync(path, 'utf8');
  const block = renderReadmeBlock(manifest);
  const bounds = readmeBlockBounds(readme);
  if (bounds) {
    readme = readme.slice(0, bounds[0]) + block + readme.slice(bounds[1]);
  } else {
    const current = /^This repository is \*\*\d+\.\d+\.\d+\*\*\. Install it with `npx mcp-lint@\d+\.\d+\.\d+`\. .*$/m;
    if (current.test(readme)) {
      readme = readme.replace(current, block);
    } else {
      const installation = /^## Installation[ \t]*$/m;
      assert.ok(installation.test(readme), 'Brak punktu synchronizacji README.');
      readme = readme.replace(installation, block + '\n\n$&');
    }
  }
  writeFileSync(path, readme);
}

export function renderReleaseLimitations(manifest) {
  return ['## Limitations', '', ...manifest.limitations.map(line => '- ' + line)].join('\n');
}

export function verifyReleaseLimitations(manifest, text) {
  const heading = '\n## Limitations\n';
  const body = '\n' + (text ?? '').replaceAll('\r\n', '\n').trimEnd() + '\n\n';
  const message = 'GitHub Release limitations differ from the product manifest';
  assert.equal(body.indexOf(heading), body.lastIndexOf(heading), message);
  assert.ok(body.includes('\n' + renderReleaseLimitations(manifest) + '\n\n'), message);
}

export function verifyPublishedReleaseNotes(manifest, text) {
  if (manifest.github_release_notes_format === undefined) return;
  assert.equal(manifest.github_release_notes_format, githubReleaseNotesFormat, 'Unsupported GitHub release notes format');
  verifyReleaseLimitations(manifest, text);
}

function renderReleaseNotes(manifest) {
  const breaking = manifest.changes?.breaking ?? [];
  return [
    `# MCP-Lint ${manifest.version}`, '', `Install: \`${manifest.install}\``, '',
    ...manifest.features.map(({ title, text }) => `- **${title}** — ${text}`), '',
    ...(breaking.length ? ['## Breaking changes', '', ...breaking.map(line => '- ' + line), ''] : []),
    renderReleaseLimitations(manifest), '',
    'The rule catalog and release evidence are in release.json.', '',
  ].join('\n');
}

export function syncOutput(root, manifest, output) {
  const encoded = encode(manifest);
  const copy = resolve(output, 'product-release.json');
  file(root, 'site/public/release.json', encoded);
  file(root, 'dist/release.json', encoded);
  file(output, 'product-release.json', encoded);
  file(root, 'site/public/release-notes.md', renderReleaseNotes(manifest));
  return copy;
}

function verifyRuleCatalogue(html, manifest) {
  const message = 'Rozjazd katalogu reguł';
  // Read the stable markers and the visible labels emitted by referenceCatalogue.
  const rows = html.match(/<li\b[^>]*\bdata-rule-entry\b[\s\S]*?<\/li>/g) ?? [];
  const actual = rows.map((row) => {
    const header = /^<li\b[^>]*\bdata-severity="([^"]+)" data-clients="([^"]*)">\s*<details id="rule-([^"]+)">/.exec(row);
    const summary = /<summary>\s*<span class="rule-entry-id"><code>([^<]+)<\/code>[\s\S]*?<span class="rule-severity rule-severity--([^"]+)">([^<]+)<\/span>/.exec(row.split('</summary>', 1)[0]);
    assert.ok(header && summary, message);
    const [, severity, clients, id] = header;
    assert.deepEqual(summary.slice(1), [id, severity, severity], message);
    return { id, severity, clients: clients ? clients.split(', ').sort() : [] };
  });
  const expected = manifest.rules.map(({ id, severity, clients }) => ({ id, severity, clients: [...clients].sort() }));
  const byId = (a, b) => a.id.localeCompare(b.id);
  assert.ok(expected.length > 0, message);
  assert.deepEqual(actual.sort(byId), expected.sort(byId), message);
}

function verifyHomeCapabilities(html, features) {
  const message = 'Rozjazd możliwości strony głównej';
  assert.equal(typeof html, 'string', message);
  const cards = html.matchAll(/<article class="capability">([\s\S]*?)<\/article>/g);
  const actual = Array.from(cards, ([, body]) => {
    const labels = /<h3>([^<]*)<\/h3>\s*<p>([^<]*)<\/p>/.exec(body);
    assert.ok(labels, message);
    return labels.slice(1);
  });
  // Compare the escaped text emitted by the homepage renderer.
  const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const expected = features.map(({ title, text }) => [escape(title), escape(text)]);
  assert.deepEqual(actual, expected, message);
}

function verifyChangelogVersion(html, version) {
  const message = 'Rozjazd wersji changelogu strony.';
  assert.equal(typeof html, 'string', message);
  const entries = html.matchAll(/<section class="reference-section changelog-release" id="v([^"]+)">([\s\S]*?)<\/section>/g);
  const versions = Array.from(entries, ([, anchor, body]) => {
    const heading = /^\s*<header>\s*<h2>v([^<]+)<\/h2>/.exec(body);
    assert.equal(heading?.[1], anchor, message);
    return anchor;
  });
  assert.equal(versions[0], version, message);
  assert.equal(new Set(versions).size, versions.length, message);
  assert.ok(versions.every(entry => compareVersions(entry.split(/[-+]/, 1)[0], version) <= 0), message);
}

export function verifySiteContent(manifest, { home, releaseNotes, changelog, catalogue }) {
  verifyHomeCapabilities(home, manifest.features);
  assert.equal(releaseNotes, renderReleaseNotes(manifest), 'Rozjazd notatek wydania.');
  verifyChangelogVersion(changelog, manifest.version);
  verifyRuleCatalogue(catalogue, manifest);
}

export function verifyBuild(root, manifest) {
  const expected = encode(manifest);
  for (const path of ['site/dist/release.json', 'dist/release.json']) {
    assert.equal(readFileSync(resolve(root, path), 'utf8'), expected, 'Dryf manifestu w ' + path);
  }
  const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
  verifyReadmeBlock(readme, manifest, 'Rozjazd README');
  const home = readFileSync(resolve(root, 'site/dist/index.html'), 'utf8');
  assert.ok(home.includes(manifest.version), 'Rozjazd strony głównej');
  verifySiteContent(manifest, {
    home,
    releaseNotes: readFileSync(resolve(root, 'site/dist/release-notes.md'), 'utf8'),
    changelog: readFileSync(resolve(root, 'site/dist/changelog/index.html'), 'utf8'),
    catalogue: readFileSync(resolve(root, 'site/dist/rules/index.html'), 'utf8'),
  });
  return { version: manifest.version, commit: manifest.commit, manifest_sha256: digest(expected), routes_verified: 3 };
}

export function verifyPublishedMetadata(manifest, npm, registry, approvedServer) {
  assert.equal(npm.description, manifest.description, 'npm description differs from approved product');
  assert.equal(registry.server.description, approvedServer.description, 'Registry description differs from approved server');
  assert.equal(registry.server.websiteUrl, approvedServer.websiteUrl, 'Registry website differs from approved server');
  assert.equal(registry.server.repository?.url, approvedServer.repository?.url,
    'Registry repository differs from approved server');
  const packageFor = server => server.packages?.find(item =>
    item.registryType === 'npm' && item.identifier === manifest.name && item.version === manifest.version);
  const expected = packageFor(approvedServer);
  const observed = packageFor(registry.server);
  assert.ok(expected && observed, 'Registry npm package differs from approved server');
  assert.deepEqual(observed.transport, expected.transport, 'Registry transport differs from approved server');
  assert.deepEqual(observed.packageArguments ?? [], expected.packageArguments ?? [],
    'Registry startup arguments differ from approved server');
}

export function verifyPublished(manifest, data, approvedIntegrity, approvedServer) {
  assert.match(approvedIntegrity ?? '', npmIntegrity, 'Approved npm SHA-512 is required');
  assert.equal(data.npm.name, manifest.name, 'npm latest package');
  assert.equal(data.npm.version, manifest.version, 'npm latest version');
  assert.equal(data.npm.dist?.integrity, approvedIntegrity, 'npm latest SHA-512 differs from approved archive');
  assert.equal(data.registry.server.version, manifest.version, 'MCP Registry latest version');
  assert.equal(data.registry.server.name, manifest.registryName, 'MCP Registry name');
  assert.equal(data.registry._meta?.['io.modelcontextprotocol.registry/official']?.status,
    'active', 'MCP Registry latest status');
  const npmPackage = data.registry.server.packages?.find((item) =>
    item.registryType === 'npm' && item.identifier === manifest.name && item.version === manifest.version);
  assert.ok(npmPackage, 'MCP Registry latest package');
  if (approvedServer) verifyPublishedMetadata(manifest, data.npm, data.registry, approvedServer);
  assert.equal(data.github.tag_name, `v${manifest.version}`, 'GitHub latest release version');
  assert.equal(data.github.draft, false, 'GitHub Release draft');
  assert.equal(data.github.prerelease, false, 'GitHub Release prerelease');
  verifyPublishedReleaseNotes(manifest, data.github.body);
  assert.equal(data.tagSha, manifest.commit, 'GitHub release tag SHA');
  assert.equal(encode(data.website), encode(manifest), 'Vercel product manifest');
  verifyReadmeBlock(data.readme, manifest, 'Rozjazd publicznego README');
  verifySiteContent(manifest, data);
  return { version: manifest.version, exact_commit: manifest.commit, manifest_sha256: digest(encode(manifest)),
    npm_integrity: approvedIntegrity };
}

async function get(url, text = false) {
  const response = await fetch(url, { signal: AbortSignal.timeout(12000), redirect: 'error', cache: 'no-store' });
  assert.ok(response.ok, `Status HTTP ${response.status} z ${new URL(url).hostname}`);
  return text ? response.text() : response.json();
}

export function readLatestGitHubRelease(url, version, { fetchImpl, ...retryOptions } = {}) {
  return retryReleaseRead(async timeoutMs => {
    const release = await fetchReleaseJson(url, { allowMissing: true, timeoutMs, fetchImpl });
    if (!release) return null;
    const tag = release.tag_name;
    assert.ok(typeof tag === 'string' && tag.startsWith('v'), 'GitHub latest release tag is invalid');
    const order = compareVersions(tag.slice(1), version);
    assert.ok(order <= 0, 'GitHub latest already points to a newer release');
    return order === 0 ? release : null;
  }, 'GitHub latest release', { waitForVisibility: true, budgetMs: 90_000, maxAttempts: 6, ...retryOptions });
}

async function fetchPublished(manifest) {
  const repo = 'robert19001-cmyk/mcp-lint';
  const api = 'https://api.github.com/repos/' + repo;
  const tag = 'v' + manifest.version;
  const [npm, registry, github, ref, website, home, releaseNotes, changelog, readme, catalogue] = await Promise.all([
    get('https://registry.npmjs.org/mcp-lint/latest'),
    get('https://registry.modelcontextprotocol.io/v0.1/servers/' + encodeURIComponent(manifest.registryName) + '/versions/latest'),
    readLatestGitHubRelease(api + '/releases/latest', manifest.version),
    get(api + '/git/ref/tags/' + tag),
    get('https://mcp-lint-alpha.vercel.app/release.json'),
    get('https://mcp-lint-alpha.vercel.app/', true),
    get('https://mcp-lint-alpha.vercel.app/release-notes.md', true),
    get('https://mcp-lint-alpha.vercel.app/changelog/', true),
    get('https://raw.githubusercontent.com/' + repo + '/' + manifest.commit + '/README.md', true),
    get('https://mcp-lint-alpha.vercel.app/rules/', true),
  ]);
  const tagSha = ref.object.type === 'tag'
    ? (await get(api + '/git/tags/' + ref.object.sha)).object.sha : ref.object.sha;
  return { npm, registry, github, tagSha, website, home, releaseNotes, changelog, readme, catalogue };
}

export function stripMaps(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = resolve(directory, entry.name);
    assert.ok(!entry.isSymbolicLink(), 'Unexpected symbolic link in build output');
    if (entry.isDirectory()) stripMaps(file);
    else if (entry.name.endsWith('.map')) unlinkSync(file);
    else if (/\.(js|css)$/.test(entry.name)) {
      const original = readFileSync(file, 'utf8');
      if (!original.includes('sourceMappingURL=')) continue;
      const clean = original.replace(/^[ \t]*\/\/[#@] sourceMappingURL=[^\r\n]*/gm, '')
        .replace(/\/\*[#@] sourceMappingURL=[^*]*\*\//g, '');
      assert.ok(!clean.includes('sourceMappingURL='), 'Unrecognized source map directive');
      writeFileSync(file, clean);
    }
  }
}

async function main() {
  const [command, path, proofPath, previousPath] = process.argv.slice(2);
  const root = process.cwd();
  if (command === 'prepare-source') {
    const { pkg } = source(root);
    const proof = path ? read(path) : {};
    syncReadme(root, { version: pkg.version, install: `npx mcp-lint@${pkg.version}`,
      features: editorialFeatures(root, pkg.version, proof.approved_capabilities, proof.base_version ?? pkg.version) });
  } else if (command === 'stage') {
    const manifest = await buildManifest(root, read(proofPath), previousPath ? read(previousPath) : null);
    syncReadme(root, manifest);
    const output = syncOutput(root, manifest, resolve(path));
    console.log(JSON.stringify({ version: manifest.version, commit: manifest.commit, rules: manifest.rules.length, output }));
  } else if (command === 'verify-build') {
    console.log(JSON.stringify(verifyBuild(root, read(path))));
  } else if (command === 'strip-maps') {
    stripMaps(resolve(root, 'dist'));
    stripMaps(resolve(root, 'site/dist'));
  } else if (command === 'verify-live') {
    assert.ok(path && proofPath, 'verify-live requires product-release.json and the approved manifest.json');
    const productBytes = readFileSync(path);
    const manifest = JSON.parse(productBytes);
    const approved = read(proofPath);
    assert.equal(approved.mode, 'package', 'Live verification requires a package release');
    assert.equal(approved.version, manifest.version, 'Approved release version');
    assert.equal(approved.commit, manifest.commit, 'Approved release commit');
    assert.equal(digest(productBytes), approved.hashes?.['product-release.json'], 'Approved product manifest SHA-256');
    const serverBytes = readFileSync(resolve(dirname(proofPath), 'server.json'));
    assert.equal(digest(serverBytes), approved.hashes?.['server.json'], 'Approved Registry manifest SHA-256');
    assert.match(approved.integrity ?? '', npmIntegrity, 'Approved npm SHA-512 is required');
    console.log(JSON.stringify(verifyPublished(manifest, await fetchPublished(manifest), approved.integrity,
      JSON.parse(serverBytes))));
  } else {
    throw new Error('Use prepare-source, stage, verify-build, strip-maps or verify-live.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
