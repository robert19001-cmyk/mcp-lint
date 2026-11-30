import type { Plugin } from 'vite';
import { allRules } from '../../src/rules/index.ts';

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function referenceCatalogue(): Plugin {
  const rules = [...allRules].sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const rows = rules.map((rule) =>
    '<li><div class="rule-catalogue-name"><code>' +
    escapeHtml(rule.id) + '</code><span>' + escapeHtml(rule.severity) +
    '</span></div><p>' + escapeHtml(rule.description) +
    '</p><p class="rule-catalogue-detail">' + escapeHtml(rule.clients.join(', ')) +
    (rule.fixClass ? ' · ' + escapeHtml(rule.fixClass) + ' fix' : '') + '</p></li>',
  ).join('\n');

  return {
    name: 'mcp-lint-reference-catalogue',
    transformIndexHtml(html) {
      return html.replace(
        '<!-- release-rule-catalogue -->',
        '<details class="rule-catalogue"><summary>Browse all ' + rules.length +
        ' rules and their default severities</summary><ul>' + rows + '</ul></details>',
      );
    },
  };
}
