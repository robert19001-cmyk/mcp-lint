import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
assert.ok(args.length === 0 || (args.length === 1 && args[0] === '--apply'),
  'Usage: node prepare-version.mjs [--apply]');
const apply = args.includes('--apply');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const changelog = readFileSync('CHANGELOG.md', 'utf8');
assert.match(pkg.version, /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/);
const sections = changelog.split(/(?=^## \[)/m);
const pending = sections.filter((section) => /^## \[Unreleased\][ \t]*$/mi.test(section));
assert.equal(pending.length, 1, 'One Unreleased changelog section is required');

const index = sections.indexOf(pending[0]);
const notes = pending[0].split(/\r?\n/).slice(1).join('\n').trim();
assert.ok(notes, 'The Unreleased section is empty');
const headings = [...notes.matchAll(/^### (.+?)[ \t]*$/gm)].map((match) => match[1].toLowerCase());
const hasBreakingMarker = headings.includes('breaking') || headings.includes('breaking changes') ||
  /^\s*[-*]\s+BREAKING(?: CHANGE)?:/m.test(notes);
let bump;

if (hasBreakingMarker) bump = 'major';
else if (headings.includes('added')) bump = 'minor';
else if (headings.some((heading) => ['changed', 'fixed', 'deprecated', 'removed', 'security'].includes(heading))) bump = 'patch';
else throw new Error('Categorize changes in Unreleased before proposing a version');
if (headings.includes('removed') && !hasBreakingMarker) {
  throw new Error('Review Removed entries and label incompatible removals as Breaking');
}

const [major, minor, patch] = pkg.version.split('.').map(BigInt);
const version = {
  major: [major + 1n, 0n, 0n],
  minor: [major, minor + 1n, 0n],
  patch: [major, minor, patch + 1n],
}[bump].join('.');
const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date());
assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
const released = '## [' + version + '] — ' + date;
assert.ok(!sections.some((section) => section.startsWith('## [' + version + ']')), 'Changelog version already exists');

const tracked = ['package.json', 'package-lock.json', 'server.json', 'src/version.ts',
  'tests/fixtures/audit/minimal-tool.baseline.json', 'CHANGELOG.md'];
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

if (apply) {
  assert.match(git('branch', '--show-current'), /^release\/[A-Za-z0-9][A-Za-z0-9._/-]*$/,
    'Apply only inside a dedicated release/* branch');
  assert.equal(git('status', '--porcelain', '--', ...tracked), '', 'Release files already contain local edits');
  execFileSync('npm', ['version', bump, '--no-git-tag-version'], { stdio: 'inherit' });
  const updated = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(updated.version, version);
  execFileSync('npm', ['run', 'version:check'], { stdio: 'inherit' });
  sections[index] = '## [Unreleased]\n\n' + released + '\n\n' + notes + '\n\n';
  writeFileSync('CHANGELOG.md', sections.join(''));
}

console.log(JSON.stringify({ current: pkg.version, proposed: version, bump, date, releaseNotes: notes, applied: apply }, null, 2));
