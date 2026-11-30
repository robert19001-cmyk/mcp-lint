import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const oid = /^[0-9a-f]{40}$/;
const digest = (input) => createHash('sha256').update(input).digest('hex');
const encode = (value) => JSON.stringify(value, null, 2) + '\n';
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const safePublicText = /\/Users\/|\.tail[\w-]+\.ts\.net|mcp-lint-command-center|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:github_pat_|ghp_|npm_|sk-ant-|xoxb-)[a-zA-Z0-9_-]{15,}/i;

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

function notes(changelog, version) {
  const headed = changelog.split(/(?=^## \[)/m);
  const section = headed.find((part) => part.split(/\r?\n/, 1)[0].startsWith('## [' + version + ']'));
  assert.ok(section, 'Brak sekcji changelogu dla ' + version);
  const group = { added: [], changed: [], fixed: [], removed: [], limitations: [] };
  let category;
  for (const line of section.split(/\r?\n/).slice(1)) {
    if (line.startsWith('### ')) category = line.slice(4).trim().toLowerCase();
    if (Object.hasOwn(group, category) && /^[-*] /.test(line)) group[category].push(line.slice(2));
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
  const result = {
    schema: 1, version: pkg.version, commit: currentCommit, evidence,
    name: pkg.name, registryName: server.name, description: pkg.description,
    install: `npx mcp-lint@${pkg.version}`, features, changes,
    limitations: proof.limitations ?? ['Specification conformance alone does not demonstrate recovery by a live agent.'],
    rules, rule_catalog_sha256: digest(encode(rules)),
  };
  assert.ok(!safePublicText.test(encode(result)), 'Manifest zawiera wzorzec prywatnych danych.');
  return result;
}

const start = '<!-- mcp-lint-release:start -->';
const end = '<!-- mcp-lint-release:end -->';

export function syncReadme(root, manifest) {
  const path = resolve(root, 'README.md');
  let readme = readFileSync(path, 'utf8');
  const block = [
    start, '', `**MCP-Lint ${manifest.version}** · \`${manifest.install}\``, '',
    ...manifest.features.map(({ title, text }) => `- **${title}** — ${text}`), '',
    `See [the rule catalog](https://mcp-lint-alpha.vercel.app/rules/) and [the changelog](CHANGELOG.md).`, '', end,
  ].join('\n');
  if (readme.includes(start) || readme.includes(end)) {
    const a = readme.indexOf(start), b = readme.indexOf(end);
    assert.ok(a >= 0 && b > a && a === readme.lastIndexOf(start) && b === readme.lastIndexOf(end));
    readme = readme.slice(0, a) + block + readme.slice(b + end.length);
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

export function syncOutput(root, manifest, output) {
  const encoded = encode(manifest);
  const copy = resolve(output, 'product-release.json');
  file(root, 'site/public/release.json', encoded);
  file(root, 'dist/release.json', encoded);
  file(output, 'product-release.json', encoded);
  const documentation = [
    `# MCP-Lint ${manifest.version}`, '', `Install: \`${manifest.install}\``, '',
    ...manifest.features.map(({ title, text }) => `- **${title}** — ${text}`), '',
    '## Limitations', '', ...manifest.limitations.map((line) => '- ' + line), '',
    'The rule catalog and release evidence are in release.json.', '',
  ].join('\n');
  file(root, 'site/public/release-notes.md', documentation);
  return copy;
}

export function verifyBuild(root, manifest) {
  const expected = encode(manifest);
  for (const path of ['site/dist/release.json', 'dist/release.json']) {
    assert.equal(readFileSync(resolve(root, path), 'utf8'), expected, 'Dryf manifestu w ' + path);
  }
  const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
  const generated = readme.slice(readme.indexOf(start), readme.indexOf(end) + end.length);
  assert.ok(generated.startsWith(start) && generated.includes(manifest.install), 'Rozjazd README');
  const home = readFileSync(resolve(root, 'site/dist/index.html'), 'utf8');
  assert.ok(home.includes(manifest.version), 'Rozjazd strony głównej');
  const markdown = readFileSync(resolve(root, 'site/dist/release-notes.md'), 'utf8');
  assert.ok(markdown.includes(manifest.install));
  assert.ok(existsSync(resolve(root, 'site/dist/rules/index.html')), 'Brak katalogu reguł w buildzie.');
  return { version: manifest.version, commit: manifest.commit, manifest_sha256: digest(expected), routes_verified: 3 };
}

export function verifyPublished(manifest, data) {
  assert.equal(data.npm.version, manifest.version, 'npm version');
  assert.equal(data.registry.server.version, manifest.version, 'MCP Registry version');
  assert.equal(data.registry.server.name, manifest.registryName, 'MCP Registry name');
  assert.ok(data.registry.server.packages.some((item) => item.identifier === manifest.name && item.version === manifest.version));
  assert.equal(data.github.tag_name, `v${manifest.version}`, 'GitHub Release version');
  assert.equal(data.github.draft, false, 'GitHub Release draft');
  assert.equal(data.tagSha, manifest.commit, 'GitHub release tag SHA');
  assert.equal(encode(data.website), encode(manifest), 'Vercel product manifest');
  assert.ok(data.readme.includes(manifest.install), 'Publiczna dokumentacja w README');
  return { version: manifest.version, exact_commit: manifest.commit, manifest_sha256: digest(encode(manifest)) };
}

async function get(url, text = false) {
  const response = await fetch(url, { signal: AbortSignal.timeout(12000), redirect: 'error' });
  assert.ok(response.ok, `Status HTTP ${response.status} z ${new URL(url).hostname}`);
  return text ? response.text() : response.json();
}

async function fetchPublished(manifest) {
  const repo = 'robert19001-cmyk/mcp-lint';
  const api = 'https://api.github.com/repos/' + repo;
  const tag = 'v' + manifest.version;
  const [npm, registry, github, ref, website, readme] = await Promise.all([
    get('https://registry.npmjs.org/mcp-lint/' + manifest.version),
    get('https://registry.modelcontextprotocol.io/v0.1/servers/' + encodeURIComponent(manifest.registryName) + '/versions/' + manifest.version),
    get(api + '/releases/tags/' + tag),
    get(api + '/git/ref/tags/' + tag),
    get('https://mcp-lint-alpha.vercel.app/release.json'),
    get('https://raw.githubusercontent.com/' + repo + '/' + manifest.commit + '/README.md', true),
  ]);
  const tagSha = ref.object.type === 'tag'
    ? (await get(api + '/git/tags/' + ref.object.sha)).object.sha : ref.object.sha;
  return { npm, registry, github, tagSha, website, readme };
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
    const manifest = read(path);
    console.log(JSON.stringify(verifyPublished(manifest, await fetchPublished(manifest))));
  } else {
    throw new Error('Use prepare-source, stage, verify-build, strip-maps or verify-live.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
