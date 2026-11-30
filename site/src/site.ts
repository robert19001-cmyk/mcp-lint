const copy = document.querySelector<HTMLButtonElement>('#copy-quick-command');
const command = document.querySelector<HTMLElement>('#quick-command');
const copyStatus = document.querySelector<HTMLElement>('#copy-status');

if (copy && command && copyStatus) {
  copy.hidden = false;
  let reset: number | undefined;

  copy.addEventListener('click', async () => {
    const label = copy.lastElementChild;
    window.clearTimeout(reset);

    try {
      await navigator.clipboard.writeText(command.textContent ?? '');
      if (label) label.textContent = 'Copied';
      copyStatus.textContent = 'Command copied.';
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(command);
      selection?.removeAllRanges();
      selection?.addRange(range);
      if (label) label.textContent = 'Selected';
      copyStatus.textContent = 'Copy the selected command manually.';
    }

    reset = window.setTimeout(() => {
      if (label) label.textContent = 'Copy';
      copyStatus.textContent = '';
    }, 1800);
  });
}
