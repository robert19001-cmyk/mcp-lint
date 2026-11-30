const copyStatus = document.querySelector<HTMLElement>('#copy-status');
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy-node]')) {
  const code = document.getElementById(button.dataset.copyNode ?? '');
  if (!code) continue;

  button.hidden = false;
  const label = button.getAttribute('aria-label') ?? 'Copy';
  let timer = 0;
  button.addEventListener('click', async () => {
    window.clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(code.textContent ?? '');
      button.textContent = 'Copied';
      button.setAttribute('aria-label', label.replace(/^Copy/, 'Copied'));
      if (copyStatus) copyStatus.textContent = 'Code copied.';
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(code);
      selection?.removeAllRanges();
      selection?.addRange(range);
      button.textContent = 'Selected';
      button.setAttribute('aria-label', 'Selected code for manual copying');
      if (copyStatus) copyStatus.textContent = 'Copy the selected code manually.';
    }
    timer = window.setTimeout(() => {
      button.textContent = 'Copy';
      button.setAttribute('aria-label', label);
      if (copyStatus) copyStatus.textContent = '';
    }, 1800);
  });
}

const filter = document.querySelector<HTMLSelectElement>('#matrix-client');
if (filter) {
  const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-matrix-client]'));
  const reason = document.querySelector<HTMLElement>('[data-matrix-reasons]');
  const messages = Array.from(reason?.querySelectorAll<HTMLElement>('[data-matrix-reason]') ?? []);
  filter.closest<HTMLElement>('[data-matrix-filter]')?.removeAttribute('hidden');
  filter.addEventListener('change', () => {
    for (const row of rows) row.hidden = Boolean(filter.value) && row.dataset.matrixClient !== filter.value;
    for (const message of messages) message.hidden = message.dataset.matrixReason !== filter.value;
  });
}
