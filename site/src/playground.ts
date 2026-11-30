import { allRules } from '../../src/rules/index.ts';
import brokenSample from '../public/examples/tools.json?raw';
import { analyze, type Analysis, type Diagnostic, type Tool, type WorkerReply } from './lint-analysis';

type SampleId = 'broken' | 'fixed';

interface Run extends Analysis {
  source: string;
  label: string;
}

const samples: Record<SampleId, string> = {
  broken: brokenSample.trimEnd(),
  fixed: `[
  {
    "name": "lookup_book",
    "title": "Look up book",
    "description": "Find a book in the example library.",
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "query": {
          "type": "string",
          "title": "Query",
          "description": "Title or author to find."
        }
      },
      "required": ["query"]
    }
  }
]`,
};

const ruleDocs = new Map(allRules.map((rule) => [rule.id, rule]));

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readTools(source: string): Tool[] {
  if (source.length > 100_000) {
    throw new Error('The playground accepts up to 100,000 characters. Use the CLI for larger files.');
  }
  if (!source.trim()) throw new Error('Paste an MCP tool or a JSON Schema to start.');

  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch (error) {
    const details = error instanceof SyntaxError ? error.message : '';
    throw new Error(`Invalid JSON. ${details}`);
  }

  let candidates: unknown[];
  if (Array.isArray(value)) {
    candidates = value;
  } else if (isObject(value) && !('inputSchema' in value) && !('name' in value)) {
    if ('tools' in value) {
      if (!Array.isArray(value.tools)) throw new Error('The tools field must contain an array.');
      candidates = value.tools;
    } else {
      candidates = [{ name: 'example_tool', title: 'Example tool', description: 'Playground input.', inputSchema: value }];
    }
  } else {
    candidates = [value];
  }

  if (candidates.length === 0) throw new Error('Add at least one tool to run the checks.');

  return candidates.map((item, index) => {
    const label = `Tool ${index + 1}`;
    if (!isObject(item) || typeof item.name !== 'string' || !isObject(item.inputSchema)) {
      throw new Error(`${label} needs a string name and an inputSchema object.`);
    }
    if (item.outputSchema !== undefined && !isObject(item.outputSchema)) {
      throw new Error(`${label} needs an object for outputSchema.`);
    }
    for (const field of ['title', 'description']) {
      if (item[field] !== undefined && typeof item[field] !== 'string') {
        throw new Error(`${label} needs a string for ${field}.`);
      }
    }
    return item as unknown as Tool;
  });
}

function brief(diagnostics: Diagnostic[]): string {
  const errors = diagnostics.filter(({ severity }) => severity === 'error').length;
  const warnings = diagnostics.filter(({ severity }) => severity === 'warning').length;
  const infos = diagnostics.filter(({ severity }) => severity === 'info').length;
  return [
    errors ? `${errors} ${errors === 1 ? 'error' : 'errors'}` : '',
    warnings ? `${warnings} ${warnings === 1 ? 'warning' : 'warnings'}` : '',
    infos ? `${infos} info` : '',
  ].filter(Boolean).join(' · ') || 'No findings';
}

function renderFinding(diagnostic: Diagnostic, multipleTools: boolean): HTMLLIElement {
  const item = document.createElement('li');
  item.className = 'demo-finding';
  item.dataset.ruleId = diagnostic.ruleId;

  const details = document.createElement('details');
  const summary = document.createElement('summary');
  const severity = document.createElement('span');
  severity.className = `demo-indicator demo-indicator--${diagnostic.severity}`;
  severity.textContent = diagnostic.severity === 'error' ? '!' : diagnostic.severity === 'warning' ? '△' : 'i';
  severity.setAttribute('aria-hidden', 'true');
  const severityText = document.createElement('span');
  severityText.className = 'visually-hidden';
  severityText.textContent = diagnostic.severity;

  const identity = document.createElement('span');
  identity.className = 'demo-finding__identity';
  const ruleId = document.createElement('code');
  ruleId.textContent = diagnostic.ruleId;
  const path = document.createElement('span');
  path.className = 'demo-finding__path';
  path.textContent = multipleTools ? `${diagnostic.toolName} · ${diagnostic.path}` : diagnostic.path;
  identity.append(ruleId, path);
  summary.append(severity, severityText, identity);

  const explanation = document.createElement('div');
  explanation.className = 'demo-finding__explanation';
  const message = document.createElement('p');
  message.textContent = diagnostic.message;
  explanation.append(message);

  const rule = ruleDocs.get(diagnostic.ruleId);
  const help = rule?.docs?.why ?? rule?.docs?.fixNote ?? rule?.description;
  if (help && help !== diagnostic.message) {
    const guidance = document.createElement('p');
    guidance.textContent = help;
    explanation.append(guidance);
  }
  if (diagnostic.clients.length) {
    const clients = document.createElement('p');
    clients.className = 'demo-meta';
    clients.textContent = `Applies to ${diagnostic.clients.join(', ')}`;
    explanation.append(clients);
  }
  details.append(summary, explanation);
  item.append(details);
  return item;
}

export function mountPlayground(host: HTMLElement): void {
  host.innerHTML = `
    <form class="demo-frame" id="lint-form" autocomplete="off">
      <div class="demo-toolbar">
        <span class="demo-toolbar__title">Example schema</span>
        <div class="demo-options" role="group" aria-label="Load an example schema">
          <button type="button" data-lint-sample="broken" aria-pressed="true">With issues</button>
          <button type="button" data-lint-sample="fixed" aria-pressed="false">Corrected</button>
        </div>
      </div>
      <div class="demo-columns">
        <div class="demo-input">
          <label class="demo-caption" for="schema-input">
            <span class="demo-caption__braces" aria-hidden="true">{ }</span>
            tools.json
          </label>
          <textarea id="schema-input" aria-label="tools.json, MCP tool schema JSON" aria-describedby="lint-error" spellcheck="false" autocomplete="off" autocapitalize="off" wrap="off" rows="18"></textarea>
          <p id="lint-error" class="demo-input-error" role="alert" hidden></p>
          <div class="demo-toolbar demo-toolbar--footer">
            <span class="demo-shortcut"><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>Enter</kbd></span>
            <button class="button button--primary demo-run" type="submit" id="lint-run"><span aria-hidden="true">▸</span> Run checks</button>
          </div>
        </div>
        <div class="demo-output">
          <div class="demo-caption demo-caption--split">
            <span>Diagnostics</span>
            <span class="demo-caption__version">mcp-lint ${import.meta.env.VITE_MCP_LINT_VERSION}</span>
          </div>
          <div class="demo-output__body">
            <p id="lint-status" class="demo-status" role="status" aria-live="polite"></p>
            <ul id="lint-diagnostics" class="demo-findings"></ul>
            <p id="lint-comparison" class="demo-comparison" hidden></p>
          </div>
        </div>
      </div>
    </form>
  `;

  const form = host.querySelector<HTMLFormElement>('#lint-form')!;
  const editor = host.querySelector<HTMLTextAreaElement>('#schema-input')!;
  const errorBox = host.querySelector<HTMLElement>('#lint-error')!;
  const status = host.querySelector<HTMLElement>('#lint-status')!;
  const findings = host.querySelector<HTMLElement>('#lint-diagnostics')!;
  const comparison = host.querySelector<HTMLElement>('#lint-comparison')!;
  const runButton = host.querySelector<HTMLButtonElement>('#lint-run')!;
  const selectors = [...host.querySelectorAll<HTMLButtonElement>('[data-lint-sample]')];
  const before = { source: samples.broken, label: 'With issues', ...analyze(readTools(samples.broken)) };
  let current = before;
  let previous: Run | undefined;
  let pending: { worker: Worker; timeout: number } | undefined;

  function updateSelection(): void {
    for (const button of selectors) {
      const sample = button.dataset.lintSample as SampleId;
      button.setAttribute('aria-pressed', String(editor.value === samples[sample]));
    }
  }

  function showError(message = ''): void {
    errorBox.hidden = !message;
    errorBox.textContent = message;
    editor.setAttribute('aria-invalid', String(Boolean(message)));
  }

  function render(stale = false): void {
    const count = brief(current.diagnostics);
    status.textContent = stale ? `Last run · ${count}` : count;
    status.dataset.tone = current.diagnostics[0]?.severity ?? 'good';
    findings.replaceChildren(...current.diagnostics.map((diagnostic) => renderFinding(diagnostic, current.toolCount > 1)));
    comparison.hidden = !previous;
    if (previous) {
      comparison.textContent = `${previous.label}: ${brief(previous.diagnostics)} → ${current.label}: ${count}`;
    }
  }

  function finish(next: Run, sample?: SampleId): void {
    if (sample === 'fixed') previous = before;
    else if (current.source !== next.source) previous = { ...current, label: current.label === 'Current' ? 'Previous' : current.label };
    current = next;
    showError();
    render();
  }

  function stopPending(): void {
    if (!pending) return;
    pending.worker.terminate();
    window.clearTimeout(pending.timeout);
    pending = undefined;
    runButton.removeAttribute('aria-disabled');
  }

  function fail(message: string): void {
    stopPending();
    showError(message);
    render(true);
  }

  function run(sample?: SampleId): void {
    stopPending();
    const source = editor.value;
    try {
      const tools = readTools(source);
      if (sample) {
        const label = sample === 'broken' ? 'With issues' : 'Corrected';
        finish({ source, label, ...analyze(tools) }, sample);
        return;
      }

      const worker = new Worker(new URL('./lint-worker.ts', import.meta.url), { type: 'module' });
      const timeout = window.setTimeout(() => fail('This schema took too long to analyze in the playground. Try fewer tools or run the CLI.'), 3_000);
      pending = { worker, timeout };
      runButton.setAttribute('aria-disabled', 'true');
      status.textContent = 'Running checks…';
      status.removeAttribute('data-tone');
      showError();

      worker.addEventListener('message', (event: MessageEvent<WorkerReply>) => {
        if (pending?.worker !== worker) return;
        stopPending();
        if ('error' in event.data) fail(event.data.error);
        else finish({ source, label: 'Current', ...event.data.result });
      });
      worker.addEventListener('error', (event) => {
        if (pending?.worker !== worker) return;
        event.preventDefault();
        fail('The browser could not start the linter. Run the CLI to check this file.');
      });
      worker.postMessage(tools);
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Unable to analyze the editor contents.');
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (pending) return;
    const sample = selectors.find((button) => button.getAttribute('aria-pressed') === 'true')?.dataset.lintSample;
    run(sample as SampleId | undefined);
  });

  editor.addEventListener('input', () => {
    stopPending();
    showError();
    updateSelection();
    status.textContent = editor.value === current.source ? brief(current.diagnostics) : `Last run · ${brief(current.diagnostics)}`;
    status.dataset.tone = current.diagnostics[0]?.severity ?? 'good';
  });

  editor.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      form.requestSubmit();
    }
  });

  for (const button of selectors) {
    button.addEventListener('click', () => {
      const sample = button.dataset.lintSample as SampleId;
      editor.value = samples[sample];
      editor.scrollTop = 0;
      editor.scrollLeft = 0;
      updateSelection();
      run(sample);
    });
  }

  editor.value = samples.broken;
  render();
}
