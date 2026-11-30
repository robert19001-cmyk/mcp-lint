export {};

const copyStatus = document.createElement('p');
copyStatus.className = 'visually-hidden';
copyStatus.setAttribute('role', 'status');
document.querySelector('main')?.append(copyStatus);

for (const figure of document.querySelectorAll<HTMLElement>('.doc-code')) {
  const caption = figure.querySelector('figcaption');
  const code = figure.querySelector('code');
  if (!caption || !code) continue;

  const example = caption.textContent?.trim() ?? 'code';
  const rule = figure.closest('.rule-entry')?.querySelector('summary code')?.textContent;
  const label = rule ? `${example} for ${rule}` : example;
  const button = document.createElement('button');
  button.className = 'doc-copy';
  button.type = 'button';
  function showLabel(action: string): void {
    button.textContent = action;
    button.setAttribute('aria-label', action + ' ' + label);
  }

  showLabel('Copy');
  caption.append(button);

  let reset: number | undefined;
  button.addEventListener('click', async () => {
    window.clearTimeout(reset);

    try {
      await navigator.clipboard.writeText(code.textContent ?? '');
      showLabel('Copied');
      copyStatus.textContent = label + ' copied.';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      showLabel('Selected');
      copyStatus.textContent = 'Copy the selected text manually.';
    }

    reset = window.setTimeout(() => {
      showLabel('Copy');
      copyStatus.textContent = '';
    }, 1600);
  });
}

const ruleFilter = document.querySelector<HTMLElement>('[data-rules-filter]');
const query = document.querySelector<HTMLInputElement>('#rule-query');
const severity = document.querySelector<HTMLSelectElement>('#rule-severity');
const client = document.querySelector<HTMLSelectElement>('#rule-client');
const ruleCount = document.querySelector<HTMLElement>('[data-rule-count]');
const emptyState = document.querySelector<HTMLElement>('[data-rules-empty]');

if (ruleFilter && query && severity && client && ruleCount && emptyState) {
  const entries = Array.from(document.querySelectorAll<HTMLElement>('[data-rule-entry]'), (node) => ({
    node,
    text: node.textContent?.toLowerCase() ?? '',
    severity: node.dataset.severity,
    clients: node.dataset.clients?.split(', ') ?? [],
  }));

  const update = () => {
    const words = query.value.trim().toLowerCase().split(/\s+/);
    let showing = 0;

    for (const entry of entries) {
      const visible =
        (!severity.value || entry.severity === severity.value) &&
        (!client.value || entry.clients.includes(client.value)) &&
        words.every((word) => entry.text.includes(word));

      entry.node.hidden = !visible;
      if (visible) showing++;
    }

    ruleCount.textContent = `${showing} of ${entries.length} rules`;
    emptyState.hidden = showing > 0;
  };

  const showLinkedRule = () => {
    const target = document.getElementById(location.hash.slice(1));
    if (target instanceof HTMLDetailsElement) target.open = true;
  };

  query.addEventListener('input', update);
  severity.addEventListener('change', update);
  client.addEventListener('change', update);
  window.addEventListener('hashchange', showLinkedRule);
  ruleFilter.hidden = false;
  update();
  showLinkedRule();
}
