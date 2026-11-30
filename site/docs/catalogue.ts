import type { Plugin } from 'vite';
import type { ClientId, Rule } from '../../src/core/rule.ts';
import { allRules } from '../../src/rules/index.ts';

const clientNames: Record<ClientId, string> = {
  claude: 'Claude',
  cline: 'Cline',
  continue: 'Continue',
  cursor: 'Cursor',
  gemini: 'Gemini',
  openai: 'OpenAI',
  vscode: 'VS Code',
  windsurf: 'Windsurf',
};

const sources: Readonly<Record<string, Readonly<{ label: string; url: string }>>> = {
  'no-required-false': {
    label: 'JSON Schema 2020-12: required',
    url: 'https://json-schema.org/draft/2020-12/json-schema-validation#name-required',
  },
  'openai/no-additional-properties': {
    label: 'OpenAI: strict mode',
    url: 'https://developers.openai.com/api/docs/guides/function-calling#strict-mode',
  },
};

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function inlineCode(text: string): string {
  return escapeHtml(text).replace(/`([^`]+)`/g, '<code>$1</code>');
}

function example(label: string, value: object): string {
  return `<figure class="doc-code">
    <figcaption>${label}</figcaption>
    <pre><code>${escapeHtml(JSON.stringify(value, null, 2))}</code></pre>
  </figure>`;
}

function renderRule(rule: Rule): string {
  const id = escapeHtml(rule.id);
  const description = inlineCode(rule.description);
  const clients = escapeHtml(rule.clients.join(', '));
  const source = sources[rule.id] ?? (rule.url ? { label: 'Rule reference', url: rule.url } : undefined);
  const fix = rule.docs?.fixNote
    ? `<p><strong>Fix.</strong> ${inlineCode(rule.docs.fixNote)}</p>`
    : '';

  return `<li class="rule-entry" data-rule-entry data-severity="${rule.severity}" data-clients="${clients}">
    <details id="rule-${id}">
      <summary>
        <span class="rule-entry-id"><code>${id}</code><span>${description}</span></span>
        <span class="rule-severity rule-severity--${rule.severity}">${rule.severity}</span>
        <span class="rule-chevron" aria-hidden="true"></span>
      </summary>
      <div class="rule-entry-body">
        <dl class="rule-meta">
          <div><dt>Client profiles</dt><dd>${escapeHtml(rule.clients.map((client) => clientNames[client]).join(', '))}</dd></div>
          <div><dt>Fix class</dt><dd>${escapeHtml(rule.fixClass ?? 'Not specified')}</dd></div>
        </dl>
        ${rule.docs ? `<p>${inlineCode(rule.docs.why)}</p>${fix}
          <div class="rule-examples">${example('Triggers a finding', rule.docs.badExample)}
            ${example('Revised fragment', rule.docs.goodExample)}</div>` : ''}
        ${source ? `<p><a href="${escapeHtml(source.url)}">${escapeHtml(source.label)}</a></p>` : ''}
        <p class="rule-entry-links">
          <a href="https://github.com/robert19001-cmyk/mcp-lint/tree/v%VITE_MCP_LINT_VERSION%/src/rules">Release rule source</a>
          <a href="#rule-${id}" aria-label="Link to ${id}">Permalink</a>
        </p>
      </div>
    </details>
  </li>`;
}

export function referenceCatalogue(): Plugin {
  const rules = [...allRules].sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const rows = rules.map(renderRule).join('\n');
  const clients = [...new Set(rules.flatMap((rule) => rule.clients))].sort();
  const options = clients.map((client) => `<option value="${client}">${clientNames[client]}</option>`).join('');

  return {
    name: 'mcp-lint-reference-catalogue',
    transformIndexHtml: {
      // Vite replaces the release token in generated HTML alongside the static page.
      order: 'pre',
      handler(html) {
        return html
          .replace('<!-- release-rule-client-options -->', options)
          .replace('<!-- release-rule-catalogue -->', () => rows);
      },
    },
  };
}
