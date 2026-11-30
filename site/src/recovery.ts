// Import the scorer directly because the public recovery entry also loads the Node stdio probe.
import { scoreRecovery } from '../../src/recover/score.ts';
import type { RecoverySampleInput } from '../../src/recover/types.ts';

const cases = {
  ambiguous: {
    kind: 'credential',
    message: 'Unauthorized.',
    note: 'The response gives the caller no next step.',
  },
  actionable: {
    kind: 'credential',
    message: 'Unauthorized. Call the reconnect tool, then retry lookup_book.',
    note: 'The response points to a tool the server exposes and tells the caller what to retry.',
  },
  blocked: {
    kind: 'permission',
    message: 'Permission denied. Open the admin dashboard.',
    note: 'An operator must change access in the dashboard. The fictional agent only has the tools listed here.',
  },
} satisfies Record<string, Pick<RecoverySampleInput, 'kind' | 'message'> & { note: string }>;

type CaseId = keyof typeof cases;
const tools = ['lookup_book', 'reconnect'];

export function mountRecovery(host: HTMLElement): void {
  host.innerHTML = `
    <div class="demo-frame recovery-demo">
      <div class="demo-toolbar">
        <span class="demo-toolbar__title">Book Index server</span>
        <div class="demo-options" role="group" aria-label="Failure scenarios">
          <button type="button" data-recovery-case="ambiguous" aria-pressed="true">Ambiguous</button>
          <button type="button" data-recovery-case="actionable" aria-pressed="false">Actionable</button>
          <button type="button" data-recovery-case="blocked" aria-pressed="false">Human required</button>
        </div>
      </div>
      <div class="demo-columns">
        <div class="demo-input">
          <div class="demo-caption">Fictional server response</div>
          <div class="demo-output__body">
            <span class="demo-meta" id="recovery-kind"></span>
            <pre class="recovery-demo__response" id="recovery-response"></pre>
            <p class="recovery-demo__note" id="recovery-note"></p>
            <div class="recovery-demo__tools">
              Available tools
              <span><code>lookup_book</code> <code>reconnect</code></span>
            </div>
          </div>
        </div>
        <div class="demo-output">
          <div class="demo-caption demo-caption--split">
            <span>Recovery check</span>
            <span class="demo-caption__version">Heuristic</span>
          </div>
          <div class="demo-output__body">
            <p class="demo-status" id="recovery-outcome" role="status" aria-live="polite"></p>
            <ul id="recovery-findings" class="demo-findings recovery-demo__findings"></ul>
            <p class="demo-meta recovery-demo__method">Checks the response against recovery rules. A live agent run would test whether recovery succeeds.</p>
          </div>
        </div>
      </div>
    </div>
  `;

  const selectors = [...host.querySelectorAll<HTMLButtonElement>('[data-recovery-case]')];
  const kind = host.querySelector<HTMLElement>('#recovery-kind')!;
  const response = host.querySelector<HTMLElement>('#recovery-response')!;
  const note = host.querySelector<HTMLElement>('#recovery-note')!;
  const outcome = host.querySelector<HTMLElement>('#recovery-outcome')!;
  const findings = host.querySelector<HTMLElement>('#recovery-findings')!;

  function show(id: CaseId): void {
    const sample = cases[id];
    const report = scoreRecovery([{ tool: 'lookup_book', kind: sample.kind, message: sample.message }], { tools });
    for (const selector of selectors) {
      selector.setAttribute('aria-pressed', String(selector.dataset.recoveryCase === id));
    }

    kind.textContent = sample.kind === 'permission' ? 'Permission error' : 'Credential error';
    response.textContent = sample.message;
    note.textContent = sample.note;
    outcome.textContent = report.errors ? `${report.errors} recovery ${report.errors === 1 ? 'error' : 'errors'}` : 'No recovery findings';
    outcome.dataset.tone = report.errors ? 'error' : 'good';
    findings.replaceChildren(...report.findings.map((finding) => {
      const item = document.createElement('li');
      item.className = 'recovery-demo__finding';
      item.dataset.recoveryRule = finding.ruleId;
      const id = document.createElement('code');
      id.textContent = finding.ruleId;
      const message = document.createElement('p');
      message.textContent = finding.message;
      item.append(id, message);
      return item;
    }));
  }

  for (const button of selectors) {
    button.addEventListener('click', () => show(button.dataset.recoveryCase as CaseId));
  }

  show('ambiguous');
}
