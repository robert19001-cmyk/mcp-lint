import { allRules } from '../../src/rules/index.ts';
import type { Analysis, Diagnostic, Tool, WorkerReply } from './lint-analysis';
import { analyzeSample, samples, summarizeDiagnostics, type SampleId } from './lint-samples';

interface Run extends Analysis {
  source: string;
}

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

function renderFinding(
  diagnostic: Diagnostic,
  multipleTools: boolean,
  showSource: (diagnostic: Diagnostic) => void,
): HTMLLIElement {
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
  const sourceButton = document.createElement('button');
  sourceButton.type = 'button';
  sourceButton.className = 'demo-source-link';
  sourceButton.setAttribute('data-show-source', '');
  sourceButton.textContent = 'Show source line';
  sourceButton.addEventListener('click', () => showSource(diagnostic));
  explanation.append(sourceButton);
  details.append(summary, explanation);
  item.append(details);
  return item;
}

function keepChangedLines(before: string[], after: string[]): void {
  // Use the shared subsequence to retain only inserted and removed lines in a small edit.
  const lengths = Array.from({ length: before.length + 1 }, () => new Uint16Array(after.length + 1));
  for (let left = before.length - 1; left >= 0; left--) {
    for (let right = after.length - 1; right >= 0; right--) {
      lengths[left][right] = before[left] === after[right]
        ? 1 + lengths[left + 1][right + 1]
        : Math.max(lengths[left + 1][right], lengths[left][right + 1]);
    }
  }

  const removed: string[] = [];
  const added: string[] = [];
  let left = 0;
  let right = 0;
  while (left < before.length && right < after.length) {
    if (before[left] === after[right]) {
      left++;
      right++;
    } else if (lengths[left + 1][right] >= lengths[left][right + 1]) {
      removed.push(before[left++]);
    } else {
      added.push(after[right++]);
    }
  }
  before.splice(0, before.length, ...removed, ...before.slice(left));
  after.splice(0, after.length, ...added, ...after.slice(right));
}

function renderComparison(target: HTMLElement, before: Run, after: Run): void {
  const counts = document.createElement('dl');
  counts.className = 'demo-comparison__counts';
  for (const [name, run] of [['Before', before], ['After', after]] as const) {
    const column = document.createElement('div');
    const label = document.createElement('dt');
    const result = document.createElement('dd');
    label.textContent = name;
    result.textContent = summarizeDiagnostics(run.diagnostics);
    column.append(label, result);
    counts.append(column);
  }

  const earlier = before.source.split('\n');
  const later = after.source.split('\n');
  let start = 0;
  while (start < Math.min(earlier.length, later.length) && earlier[start] === later[start]) start++;
  let end = 0;
  while (end < Math.min(earlier.length, later.length) - start && earlier[earlier.length - end - 1] === later[later.length - end - 1]) end++;

  const removed = earlier.slice(start, earlier.length - end);
  const added = later.slice(start, later.length - end);
  const exact = removed.length * added.length <= 50_000;
  if (exact && removed.length && added.length) keepChangedLines(removed, added);

  const details = document.createElement('details');
  details.className = 'demo-comparison__diff';
  const summary = document.createElement('summary');
  summary.textContent = exact ? 'View changed lines' : 'View edited range';
  const changes = document.createElement('div');
  for (const [kind, changed] of [['removed', removed], ['added', added]] as const) {
    if (!changed.length) continue;
    const pre = document.createElement('pre');
    pre.dataset.change = kind;
    pre.setAttribute('aria-label', kind === 'removed' ? 'Before' : 'After');
    const visible = changed.slice(0, 8).map((line) => {
      const snippet = line.length > 180 ? `${line.slice(0, 179)}…` : line;
      return exact ? `${kind === 'removed' ? '−' : '+'} ${snippet}` : snippet;
    });
    if (changed.length > 8) visible.push(`… ${changed.length - 8} more lines`);
    pre.textContent = visible.join('\n');
    changes.append(pre);
  }
  details.append(summary, changes);
  target.replaceChildren(counts, details);
}

export function mountPlayground(host: HTMLElement): void {
  host.innerHTML = `
    <form class="demo-frame" id="lint-form" autocomplete="off">
      <div class="demo-toolbar">
        <div class="demo-toolbar__title"><span class="demo-workbench-icon" aria-hidden="true">{ }</span> Tool schema</div>
        <div class="demo-options" role="group" aria-label="Load an example schema">
          <button type="button" data-lint-sample="broken" aria-pressed="true">With issues</button>
          <button type="button" data-lint-sample="fixed" aria-pressed="false">Corrected</button>
        </div>
      </div>
      <div class="demo-columns">
        <div class="demo-input">
          <label class="demo-caption" for="schema-input">
            <span class="demo-caption__braces" aria-hidden="true">{ }</span> tools.json
            <span class="demo-caption__type" aria-hidden="true">JSON</span>
          </label>
          <div class="demo-editor">
            <div class="demo-editor__highlight" aria-hidden="true" hidden></div>
            <div class="demo-editor__gutter" aria-hidden="true"><span class="demo-editor__numbers"></span></div>
            <textarea id="schema-input" aria-label="tools.json, MCP tool schema JSON" aria-describedby="lint-error" spellcheck="false" autocomplete="off" autocapitalize="off" wrap="off" rows="15"></textarea>
          </div>
          <p id="lint-editor-announcement" class="visually-hidden" role="status"></p>
          <p id="lint-error" class="demo-input-error" role="alert" hidden></p>
          <div class="demo-toolbar demo-toolbar--footer">
            <button class="demo-copy" type="button" id="lint-copy"><span aria-hidden="true"></span><span>Copy JSON</span></button>
            <div class="demo-run-group">
              <span class="demo-shortcut"><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>Enter</kbd></span>
              <button class="button button--primary demo-run" type="submit" id="lint-run"><span aria-hidden="true">▸</span> Analyze</button>
            </div>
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
            <div id="lint-comparison" class="demo-comparison" hidden></div>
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
  const copyButton = host.querySelector<HTMLButtonElement>('#lint-copy')!;
  const copyLabel = copyButton.querySelector<HTMLElement>('span:last-child')!;
  const editorFrame = host.querySelector<HTMLElement>('.demo-editor')!;
  const editorNumbers = host.querySelector<HTMLElement>('.demo-editor__numbers')!;
  const editorHighlight = host.querySelector<HTMLElement>('.demo-editor__highlight')!;
  const editorAnnouncement = host.querySelector<HTMLElement>('#lint-editor-announcement')!;
  const selectors = [...host.querySelectorAll<HTMLButtonElement>('[data-lint-sample]')];
  const before = { source: samples.broken, ...analyzeSample('broken') };
  let current = before;
  let previous: Run | undefined;
  let pending: { worker: Worker; timeout: number } | undefined;

  let highlightedLine: number | undefined;
  let lineCount = 1;
  let copiedTimer: number | undefined;

  function paintEditorRail(): void {
    const style = window.getComputedStyle(editor);
    const lineHeight = Number.parseFloat(style.lineHeight);
    const paddingTop = Number.parseFloat(style.paddingTop);
    if (!lineHeight) return;

    const hiddenLines = Math.max(0, Math.floor((editor.scrollTop - paddingTop) / lineHeight));
    const first = hiddenLines + 1;
    const visible = Math.ceil(editor.clientHeight / lineHeight) + 1;
    const count = Math.max(0, Math.min(visible, lineCount - hiddenLines));
    editorNumbers.textContent = Array.from({ length: count }, (_, index) => first + index).join('\n');
    editorNumbers.style.insetBlockStart = `${paddingTop + hiddenLines * lineHeight - editor.scrollTop}px`;
    editorHighlight.hidden = highlightedLine === undefined;
    if (highlightedLine !== undefined) {
      editorHighlight.style.insetBlockStart = `${paddingTop + (highlightedLine - 1) * lineHeight - editor.scrollTop}px`;
    }
  }

  async function showSource(diagnostic: Diagnostic): Promise<void> {
    const source = current.source;
    if (editor.value !== source) {
      editorAnnouncement.textContent = 'Analyze the edited JSON to locate the current finding.';
      status.textContent = 'Analyze the edited JSON to locate this finding.';
      return;
    }

    try {
      const location = (await import('./lab-source')).locateSource(source, diagnostic);
      if (editor.value !== source || current.source !== source) return;
      if (!location) throw new Error('Source line unavailable');
      highlightedLine = location.line;
      editorFrame.dataset.highlightLine = String(location.line);
      editor.focus();
      editor.setSelectionRange(location.start, location.end);
      const editorStyle = window.getComputedStyle(editor);
      const lineHeight = Number.parseFloat(editorStyle.lineHeight);
      const offset = Number.parseFloat(editorStyle.paddingTop) + (location.line - 1) * lineHeight;
      if (offset < editor.scrollTop || offset + lineHeight > editor.scrollTop + editor.clientHeight) {
        editor.scrollTop = Math.max(0, offset - 3 * lineHeight);
      }
      paintEditorRail();
      editorAnnouncement.textContent = `Highlighted line ${location.line} in tools.json.`;
    } catch {
      editorAnnouncement.textContent = 'Source line unavailable. Use the diagnostic path to find the affected field.';
      status.textContent = 'Use the diagnostic path to find the affected field.';
    }
  }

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
    const count = summarizeDiagnostics(current.diagnostics);
    status.textContent = stale ? `Last run · ${count}` : count;
    status.dataset.tone = current.diagnostics[0]?.severity ?? 'good';
    findings.replaceChildren(...current.diagnostics.map((diagnostic) =>
      renderFinding(diagnostic, current.toolCount > 1, (item) => { void showSource(item); }),
    ));
    comparison.hidden = !previous;
    if (previous) renderComparison(comparison, previous, current);
    paintEditorRail();
  }

  function finish(next: Run, sample?: SampleId): void {
    if (sample === 'fixed') previous = before;
    else if (sample === 'broken') previous = undefined;
    else if (current.source !== next.source) previous = current;
    highlightedLine = undefined;
    delete editorFrame.dataset.highlightLine;
    current = next;
    lineCount = editor.value.split('\n').length;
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
      if (sample) {
        finish({ source, ...analyzeSample(sample) }, sample);
        return;
      }

      const tools = readTools(source);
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
        else finish({ source, ...event.data.result });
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
    lineCount = editor.value.split('\n').length;
    highlightedLine = undefined;
    delete editorFrame.dataset.highlightLine;
    paintEditorRail();
    const count = summarizeDiagnostics(current.diagnostics);
    status.textContent = editor.value === current.source ? count : `Last run · ${count}`;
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

  copyButton.addEventListener('click', async () => {
    window.clearTimeout(copiedTimer);
    try {
      await navigator.clipboard.writeText(editor.value);
      copyLabel.textContent = 'Copied';
      editorAnnouncement.textContent = 'JSON copied.';
    } catch {
      editor.focus();
      editor.select();
      copyLabel.textContent = 'Selected';
      editorAnnouncement.textContent = 'Copy the selected JSON manually.';
    }
    copiedTimer = window.setTimeout(() => { copyLabel.textContent = 'Copy JSON'; }, 1800);
  });
  editor.addEventListener('scroll', paintEditorRail, { passive: true });
  if ('ResizeObserver' in window) new ResizeObserver(paintEditorRail).observe(editor);

  editor.value = samples.broken;
  lineCount = editor.value.split('\n').length;
  render();
}
