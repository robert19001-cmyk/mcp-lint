import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import { LintEngine } from '../src/core/engine.ts';
import { buildCompatMatrix, type CompatCell } from '../src/core/compat-matrix.ts';
import type { ClientId, MCPTool } from '../src/core/rule.ts';
import { allRules } from '../src/rules/index.ts';
import manifest from './release-capabilities.json' with { type: 'json' };

const names: Record<ClientId, string> = {
  claude: 'Claude', cursor: 'Cursor', gemini: 'Gemini', vscode: 'VS Code', windsurf: 'Windsurf',
  cline: 'Cline', openai: 'OpenAI', continue: 'Continue',
};
const recoveryGraphArtwork = 'M13 28h8v8h-8zM21 32h8l12-13h7m-19 13 12 13h7M48 15h8v8h-8zM48 41h8v8h-8z';
const art: Record<string, string> = {
  schema: 'M20 14h28v34H20zM26 25l-4 5 4 5m16-10 4 5-4 5m-5-13-6 16',
  compatibility: 'M18 17h29v29H18zM28 17v29m10-29v29M18 27h29M18 37h29m3-18 5 5 9-10',
  recovery: 'M12 32h15l14-12h15M27 32l14 13h15M51 15l5 5-5 5m0 15 5 5-5 5',
  fixes: 'M13 47h44M19 43l5-13 21-17 8 9-21 17zM39 18l8 9',
  regressions: 'M13 15v37h47M18 38l11-12 11 7 14-14m-8 0h8v8',
  ci: 'M10 32h13m8 0h12m8 0h12M23 28v8m8-8v8m12-8v8m8-8v8M29 19l7-5 7 5-7 5z',
  reporting: 'M20 13h26l9 9v31H20zM46 13v10h9M27 30h21m-21 7h21m-21 7h13',
  'recovery-v2': 'M13 32h16l12-12h15M29 32l12 13h15M51 15l5 5-5 5M50 41l8 8m0-8-8 8',
  'observed-traces': 'M14 21h7v7h-7zM21 25h9l9 15h8M47 36h8v8h-8zM31 25h15m4-4 5 4-5 4',
  'recovery-proofs': 'M18 14h25l8 8v28H18zM43 14v9h8M25 35l5 5 10-13',
  'outcome-model': recoveryGraphArtwork,
  'trace-recovery-plans': recoveryGraphArtwork,
  'quality-badges': 'M25 20h22v16H25zM30 36l-3 12 8-5 8 5-3-12M32 28l3 3 6-7',
  'server-scoreboard': 'M13 50h46M21 50V36h9v14M35 50V26h9v24M49 50V16h9v34',
  'response-validation': 'M17 14h24l9 9v12m-9-21v9h9M17 14v38h15M24 28h16m-16 7h11M42 43l5 5 10-11',
};
const marks = {
  error: 'M6 2 11 11H1ZM6 5v2m0 2v.5',
  warning: 'M6 1 11 6 6 11 1 6Zm0 3v2m0 2v.5',
  none: 'M2 6h8',
  live: 'M6 1a5 5 0 1 1 0 10 5 5 0 1 1 0-10Zm0 2v3l2 1',
};

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function symbol(kind: keyof typeof marks): string {
  return `<svg viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="${marks[kind]}"/></svg>`;
}

function fixture(file: string): MCPTool[] {
  return JSON.parse(readFileSync(new URL(`./public/examples/${file}`, import.meta.url), 'utf8')) as MCPTool[];
}

function renderCell(cell: CompatCell): string {
  const warnings = cell.issues.filter(issue => issue.severity === 'warning').length;
  const infos = cell.issues.length - cell.errorCount - warnings;
  const kind = cell.errorCount ? 'error' : cell.issues.length ? 'warning' : 'none';
  const label = [
    cell.errorCount ? `${cell.errorCount} error${cell.errorCount === 1 ? '' : 's'}` : '',
    warnings ? `${warnings} warning${warnings === 1 ? '' : 's'}` : '',
    infos ? `${infos} info` : '',
  ].filter(Boolean).join(', ') || 'No findings';
  return `<span class="matrix-cell" data-kind="${kind}">${symbol(kind)}${label}</span>`;
}

function renderMatrix(base: string): string {
  const engine = new LintEngine(allRules, { maxDepth: 5 });
  const before = fixture('tools.json');
  const after = fixture('tools-corrected.json');
  const beforeMatrix = buildCompatMatrix(before, engine.lint(before));
  const afterMatrix = buildCompatMatrix(after, engine.lint(after));
  const beforeCells = beforeMatrix.cells[before[0].name];
  const afterCells = afterMatrix.cells[after[0].name];
  const rows = beforeMatrix.clients.map(client => `
    <tr data-matrix-client="${client}"><th scope="row">${names[client]}</th><td>${renderCell(beforeCells[client])}</td>
    <td class="matrix-current">${renderCell(afterCells[client])}</td><td><span class="matrix-cell" data-kind="none">${symbol('live')}Not measured</span></td></tr>`).join('');
  const options = beforeMatrix.clients.map(client => `<option value="${client}">${names[client]}</option>`).join('');
  const reasons = beforeMatrix.clients.map(client => {
    const issues = [...new Map([...beforeCells[client].issues, ...afterCells[client].issues].map(issue => [issue.ruleId, issue])).values()];
    return `<div data-matrix-reason="${client}" hidden><strong>${names[client]} findings in these samples</strong>${
      issues.length ? `<ul>${issues.map(issue => `<li><a href="${base}rules/#rule-${encodeURIComponent(issue.ruleId)}"><code>${escapeHtml(issue.ruleId)}</code></a> ${escapeHtml(issue.message)}</li>`).join('')}</ul>` : '<p>No rules fired in either sample.</p>'
    }</div>`;
  }).join('');
  return `<div class="matrix-shell">
    <div class="matrix-bar"><span>Fixture <code>lookup_book</code></span><label data-matrix-filter hidden>Client profile <select id="matrix-client"><option value="">All profiles</option>${options}</select></label></div>
    <div class="matrix-scroller" tabindex="0" role="region" aria-label="Static compatibility results">
      <table class="compat-table"><caption class="visually-hidden">Static diagnostics for original and corrected tool definitions</caption>
        <thead><tr><th scope="col">Client profile</th><th scope="col">With issues</th><th scope="col" class="matrix-current">Corrected</th><th scope="col">Live client test</th></tr></thead><tbody>${rows}</tbody>
      </table>
    </div>
    <p class="matrix-note">Errors mark a static incompatibility under that profile. No findings means the rules stayed silent for this fixture. The table does not measure whether a real client accepts it.</p>
    <div class="matrix-reasons" data-matrix-reasons><p data-matrix-reason="">Select a client to see the underlying findings.</p>${reasons}</div>
  </div>`;
}

type Capability = (typeof manifest.capabilities)[number] & { since?: string };

function isAvailable(since: string, version: string): boolean {
  const available = version.split('.').map(Number);
  const required = since.split('.').map(Number);
  const difference = available.map((part, index) => part - required[index]).find(part => part !== 0);
  return (difference ?? 0) >= 0;
}

export function homeData(version: string, base: string): Plugin {
  const released = (manifest.capabilities as Capability[]).filter(item => isAvailable(item.since ?? manifest.verifiedVersion, version));
  return {
    name: 'mcp-lint-home-data',
    transformIndexHtml(html) {
      if (!html.includes('<!-- home-compatibility -->')) return html;
      const rows = released.map(item => {
        const drawing = art[item.id];
        if (!drawing) throw new Error(`Missing artwork for website capability ${item.id}`);
        return `<article class="capability">
          <svg class="capability-art" viewBox="0 0 72 66" aria-hidden="true"><path fill="#e7efff" stroke="#bacbf0" d="M4 8h64v50H4z"/><path d="${drawing}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>
          <div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.text)}</p></div>
        </article>`;
      }).join('');
      return html.replace('<!-- home-compatibility -->', renderMatrix(base))
        .replace('<!-- home-capabilities -->', `<div class="capability-set">${rows}</div>`);
    },
  };
}
