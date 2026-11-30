// The public recovery entry also loads the Node stdio probe. The scorer runs here in the browser.
import { scoreRecovery } from '../../src/recover/score.ts';
import type { RecoverySampleInput } from '../../src/recover/types.ts';

interface Example {
  label: string;
  kindLabel: string;
  sample: RecoverySampleInput;
  available: string[];
  decision: string;
  next: string;
}

const cases = {
  ambiguous: {
    label: 'Ambiguous',
    kindLabel: 'Credential error',
    sample: { tool: 'lookup_book', kind: 'credential', message: 'Unauthorized.' },
    available: ['lookup_book', 'reconnect'],
    decision: 'Clarify the failure',
    next: 'The reply gives the agent no way to tell which available tool could restore access.',
  },
  blocked: {
    label: 'No available step',
    kindLabel: 'Permission error',
    sample: { tool: 'lookup_book', kind: 'permission', message: 'Permission denied. Open the admin dashboard.' },
    available: ['lookup_book', 'reconnect'],
    decision: 'Hand off to a person',
    next: 'The available tools cannot grant access. A person can review the request in the dashboard.',
  },
  unknown: {
    label: 'Unknown execution',
    kindLabel: 'Timeout',
    sample: {
      tool: 'create_reading_list',
      kind: 'timeout',
      message: 'The reading list request timed out. Execution status is unknown.',
      durationMs: 17_600,
    },
    available: ['create_reading_list'],
    decision: 'Confirm execution',
    next: 'The request may already have created the list. Verify its state before considering a repeat, and ask a person if a status check is unavailable.',
  },
  actionable: {
    label: 'Actionable',
    kindLabel: 'Credential error',
    sample: {
      tool: 'lookup_book',
      kind: 'credential',
      message: 'Unauthorized. Call the reconnect tool, then retry lookup_book.',
    },
    available: ['lookup_book', 'reconnect'],
    decision: 'Take the named step',
    next: 'The agent has the named reconnect tool. In this example the original lookup is read-only, and it can be repeated after a successful reconnect.',
  },
} satisfies Record<string, Example>;

type CaseId = keyof typeof cases;

const caseIds = Object.keys(cases) as CaseId[];

export function mountRecovery(host: HTMLElement): void {
  host.innerHTML = `
    <div class="demo-frame recovery-demo">
      <div class="demo-toolbar">
        <div class="demo-toolbar__title">
          <span class="demo-workbench-icon recovery-demo__icon" aria-hidden="true"></span> Test responses
        </div>
        <div class="demo-options" role="group" aria-label="Failure scenarios"></div>
      </div>
      <div class="demo-columns">
        <div class="demo-input">
          <div class="demo-caption demo-caption--split">Fictional tool reply <span id="recovery-kind"></span></div>
          <div class="demo-output__body">
            <pre class="recovery-demo__response" id="recovery-response"></pre>
            <div class="recovery-demo__tools">Available tools <span id="recovery-tools"></span></div>
          </div>
        </div>
        <div class="demo-output">
          <div class="demo-caption demo-caption--split">
            <span>Engine diagnostics</span>
            <span class="demo-caption__version">Heuristic</span>
          </div>
          <div class="demo-output__body">
            <p class="demo-status" id="recovery-outcome" role="status"></p>
            <ul id="recovery-findings" class="demo-findings recovery-demo__findings"></ul>
            <p class="demo-meta recovery-demo__method" id="recovery-method"></p>
          </div>
        </div>
      </div>
      <section class="recovery-route" aria-labelledby="recovery-route-title">
        <h3 id="recovery-route-title">Illustrative decision path</h3>
        <div class="recovery-route__tree">
          <div class="recovery-route__step"><span class="recovery-route__symbol" aria-hidden="true"></span>Tool reply</div>
          <div class="recovery-route__step"><span class="recovery-route__symbol" aria-hidden="true"></span>Recovery check</div>
          <ul class="recovery-route__branches" aria-label="Possible next steps"></ul>
        </div>
        <p id="recovery-note" class="recovery-route__note"></p>
      </section>
    </div>
  `;

  const options = host.querySelector<HTMLElement>('.demo-options')!;
  const branches = host.querySelector<HTMLElement>('.recovery-route__branches')!;
  const kind = host.querySelector<HTMLElement>('#recovery-kind')!;
  const response = host.querySelector<HTMLElement>('#recovery-response')!;
  const note = host.querySelector<HTMLElement>('#recovery-note')!;
  const outcome = host.querySelector<HTMLElement>('#recovery-outcome')!;
  const findings = host.querySelector<HTMLElement>('#recovery-findings')!;
  const availableTools = host.querySelector<HTMLElement>('#recovery-tools')!;
  const method = host.querySelector<HTMLElement>('#recovery-method')!;

  for (const id of caseIds) {
    const scenario = cases[id];
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.recoveryCase = id;
    button.textContent = scenario.label;
    button.addEventListener('click', () => show(id));
    options.append(button);

    const branch = document.createElement('li');
    branch.dataset.recoveryBranch = id;
    branch.textContent = scenario.decision;
    branches.append(branch);
  }

  function show(id: CaseId): void {
    const scenario = cases[id];
    const report = scoreRecovery([scenario.sample], { tools: scenario.available });

    for (const selector of options.querySelectorAll('button')) {
      selector.setAttribute('aria-pressed', String(selector.dataset.recoveryCase === id));
    }
    for (const branch of branches.querySelectorAll('li')) {
      if (branch.dataset.recoveryBranch === id) branch.setAttribute('aria-current', 'step');
      else branch.removeAttribute('aria-current');
    }

    kind.textContent = scenario.kindLabel;
    response.textContent = scenario.sample.message ?? '';
    note.textContent = scenario.next;
    method.textContent = id === 'unknown'
      ? 'The scorer flags the timeout and warns that the execution state is unknown. Verify the state separately.'
      : 'The scorer checks the reply for recovery cues. These scenarios do not measure agent outcomes.';
    availableTools.replaceChildren(...scenario.available.map((tool) => {
      const name = document.createElement('code');
      name.textContent = tool;
      return name;
    }));
    const summary = [
      report.errors ? `${report.errors} recovery ${report.errors === 1 ? 'error' : 'errors'}` : '',
      report.warnings ? `${report.warnings} recovery ${report.warnings === 1 ? 'warning' : 'warnings'}` : '',
    ].filter(Boolean).join(' · ');
    outcome.textContent = summary || 'No recovery findings';
    outcome.dataset.tone = report.errors ? 'error' : report.warnings ? 'warning' : 'good';
    findings.replaceChildren(...report.findings.map((finding) => {
      const item = document.createElement('li');
      item.className = 'recovery-demo__finding';
      item.dataset.recoveryRule = finding.ruleId;
      const rule = document.createElement('code');
      rule.textContent = finding.ruleId;
      const message = document.createElement('p');
      message.textContent = finding.message;
      item.append(rule, message);
      return item;
    }));
  }

  show('ambiguous');
}
