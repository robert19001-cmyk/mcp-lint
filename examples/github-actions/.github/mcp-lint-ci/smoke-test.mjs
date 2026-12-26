// Run from the repository root after installing the isolated lockfile.
// Does not change tracked snapshots or contact a running MCP server.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = 'mcp/tools.baseline.json';
const current = 'mcp/tools.json';
const examples = 'examples/mcp-lint';
const config = '.github/mcp-lint-ci/config.json';
const cli = '.github/mcp-lint-ci/node_modules/mcp-lint/dist/index.js';
const guard = '.github/mcp-lint-ci/validate-snapshots.mjs';
const tmp = mkdtempSync(join(tmpdir(), 'mcp-lint-smoke-'));

function run(args, expected) {
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, expected, `${args.join(' ')}: ${result.stderr}`);
  return result.stdout;
}

function check(path, expected) {
  return JSON.parse(run([cli, 'check', path, '--config', config, '--format', 'json'], expected));
}
function diff(path, expected) {
  return JSON.parse(run([cli, 'diff', base, path, '--config', config, '--format', 'json'], expected));
}
function badge(path, file, gradeAndScore) {
  const out = join(tmp, file);
  run([cli, 'badge', path, '--config', config, '--format', 'svg', '--label', 'mcp-lint', '--out', out], 0);
  const svg = readFileSync(out, 'utf8');
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  assert.ok(svg.includes(gradeAndScore), svg);
  assert.match(svg.trim(), /<\/svg>$/);
  return svg;
}

try {
  assert.equal(run([cli, '--version'], 0).trim(), '1.5.0');
  run([guard, base, current], 0);
  assert.equal(check(current, 0).length, 0);
  assert.equal(diff(current, 0).summary.introduced, 0);
  const clean = badge(current, 'clean.svg', 'A 100/100');
  assert.equal(clean, badge(current, 'same.svg', 'A 100/100'));
  console.log('PASS: clean schemas, no regressions, deterministic A 100/100 SVG');

  const regression = `${examples}/tools.regression.json`;
  run([guard, base, regression], 0);
  assert.ok(check(regression, 1).some(d => d.ruleId === 'no-required-false' && d.severity === 'error'));
  assert.ok(diff(regression, 1).introduced.some(d => d.ruleId === 'no-required-false' && d.severity === 'error'));
  badge(regression, 'regression.svg', 'B 85/100');
  console.log('PASS: introduced error fails check and diff; SVG still generated');

  const warning = `${examples}/tools.warning.json`;
  assert.ok(check(warning, 0).some(d => d.severity === 'warning'));
  assert.ok(diff(warning, 0).introduced.some(d => d.severity === 'warning'));
  badge(warning, 'warning.svg', 'A 95/100');
  console.log('PASS: warning reported without failing the default policy');

  run([guard, base, `${examples}/tools.empty.json`], 1);
  run([guard, base, `${examples}/tools.malformed.json.example`], 1);
  run([guard, 'does-not-exist.json', current], 1);
  run([cli, 'diff', 'does-not-exist.json', current, '--config', config], 2);
  console.log('PASS: empty, malformed and missing inputs rejected; missing diff input exits 2');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
