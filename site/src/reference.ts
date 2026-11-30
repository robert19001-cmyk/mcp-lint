export {};

const copyStatus = document.createElement('p');
copyStatus.className = 'visually-hidden';
copyStatus.setAttribute('role', 'status');
document.querySelector('.reference-content')?.append(copyStatus);

for (const figure of document.querySelectorAll<HTMLElement>('.doc-code')) {
  const caption = figure.querySelector('figcaption');
  const code = figure.querySelector('code');
  if (!caption || !code) continue;

  const label = caption.textContent?.trim() ?? 'code';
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
