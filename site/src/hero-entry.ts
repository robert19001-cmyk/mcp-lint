import { analyzeSample, summarizeDiagnostics } from './lint-samples';

const initial = analyzeSample('broken').diagnostics;
const finding = initial.find(item => item.ruleId === 'no-required-false') ?? initial[0];
const before = summarizeDiagnostics(initial);
const after = summarizeDiagnostics(analyzeSample('fixed').diagnostics);
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
const phases = [
  { title: 'The agent sends a request', status: 'tools/list', detail: 'The agent asks which tools the server exposes.', route: 'out', tone: 'flow', from: 0.03, to: 0.29, duration: 1700 },
  { title: 'The packet reaches the tool', status: 'lookup_book', detail: 'The server advertises the lookup tool and its query input.', route: 'out', tone: 'flow', from: 0.29, to: 0.97, duration: 1800 },
  { title: 'The tool returns its definition', status: 'inputSchema', detail: 'The saved definition contains the field the agent will rely on.', route: 'return', tone: 'flow', from: 0.03, to: 0.21, duration: 1700 },
  { title: 'An input contract is invalid', status: 'required: false', detail: 'The definition puts a boolean on the query property.', route: 'return', tone: 'error', from: 0.21, to: 0.29, duration: 1700 },
  { title: 'Run the linter on the saved schema', status: before, detail: 'MCP-Lint evaluates the stored definition against its schema rules.', route: 'return', tone: 'error', from: 0.29, to: 0.48, duration: 1800 },
  { title: 'Schema finding', status: finding?.ruleId ?? before, detail: 'The required names belong in a list on the parent object.', route: 'return', tone: 'error', from: 0.48, to: 0.54, duration: 2800 },
  { title: 'Review the corrected schema', status: 'required: ["query"]', detail: 'This example removes the invalid field and keeps the required list on its parent.', route: 'return', tone: 'flow', from: 0.54, to: 0.43, duration: 2500 },
  { title: 'Verify the corrected sample', status: after, detail: 'The corrected definition runs through the same schema rules.', route: 'return', tone: 'verified', from: 0.43, to: 0.71, duration: 2700 },
  { title: 'The check returns', status: 'Static result', detail: 'Verification applies to the saved sample. A live client test is a separate step.', route: 'return', tone: 'verified', from: 0.71, to: 0.97, duration: 1650 },
] as const;
const jumps: Record<string, number> = { request: 0, diagnose: 5, verify: 7 };

function mountInstrument(root: HTMLElement): void {
  const scene = root.querySelector<SVGSVGElement>('.signal-scene')!;
  const packet = scene.querySelector<SVGCircleElement>('.scene-packet')!;
  const geometries = {
    out: scene.querySelector<SVGPathElement>('#route-out')!,
    return: scene.querySelector<SVGPathElement>('#route-return')!,
  };
  const lengths = { out: geometries.out.getTotalLength(), return: geometries.return.getTotalLength() };
  const title = root.querySelector<HTMLElement>('[data-hero-title]')!;
  const status = root.querySelector<HTMLElement>('[data-hero-status]')!;
  const detail = root.querySelector<HTMLElement>('[data-hero-detail]')!;
  const announcement = root.querySelector<HTMLElement>('[data-hero-announcement]')!;
  const controls = root.querySelector<HTMLElement>('[data-hero-controls]')!;
  const pause = root.querySelector<HTMLButtonElement>('[data-hero-pause]')!;
  const choices = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-hero-jump]'));
  const ticks = Array.from(root.querySelectorAll<Element>('.trace-ticks > span'));
  let frame = 0;
  let elapsed = 0;
  let previousTime = 0;
  let active = jumps.diagnose;
  let onScreen = false;
  let playing = !reduced.matches;

  function move(progress: number): void {
    const phase = phases[active];
    const position = phase.from + (phase.to - phase.from) * progress;
    const point = geometries[phase.route].getPointAtLength(lengths[phase.route] * position);
    packet.setAttribute('transform', `translate(${point.x.toFixed(2)} ${point.y.toFixed(2)})`);
  }

  function show(index: number, announce = false): void {
    active = index;
    const phase = phases[index];
    scene.dataset.tone = phase.tone;
    scene.dataset.route = phase.route;
    root.dataset.tone = phase.tone;
    root.dataset.traceStep = String(index);
    title.textContent = phase.title;
    status.textContent = phase.status;
    detail.textContent = phase.detail;
    choices.forEach(button => button.setAttribute('aria-pressed', String(jumps[button.dataset.heroJump ?? ''] === index)));
    ticks.forEach((tick, position) => tick.classList.toggle('is-current', position === index));
    if (announce) announcement.textContent = `${phase.title}. ${phase.status}. ${phase.detail}`;
    move(0.6);
  }

  function tick(now: number): void {
    if (previousTime) elapsed += Math.min(now - previousTime, 100);
    previousTime = now;
    if (elapsed >= phases[active].duration) {
      elapsed = 0;
      show((active + 1) % phases.length);
    }
    move(elapsed / phases[active].duration);
    frame = requestAnimationFrame(tick);
  }

  function sync(): void {
    const visible = onScreen && !document.hidden;
    const animate = visible && playing && !reduced.matches;
    root.dataset.tracePlayback = reduced.matches ? 'reduced' : !visible ? 'offscreen' : playing ? 'running' : 'paused';
    pause.hidden = reduced.matches;
    pause.textContent = playing ? 'Pause trace' : 'Play trace';
    if (animate && !frame) frame = requestAnimationFrame(tick);
    if (!animate && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
      previousTime = 0;
    }
  }

  new IntersectionObserver(entries => {
    onScreen = entries[0].isIntersecting;
    if (!onScreen) {
      scene.style.removeProperty('--scene-x');
      scene.style.removeProperty('--scene-y');
    }
    sync();
  }, { threshold: 0.12 }).observe(root);
  document.addEventListener('visibilitychange', sync);
  reduced.addEventListener('change', () => {
    if (reduced.matches) {
      playing = false;
      show(jumps.diagnose);
    }
    sync();
  });
  pause.addEventListener('click', () => {
    playing = !playing;
    sync();
  });
  for (const button of choices) {
    button.addEventListener('click', () => {
      playing = false;
      elapsed = 0;
      show(jumps[button.dataset.heroJump ?? ''], true);
      sync();
    });
  }
  root.querySelector('.scene-window')?.addEventListener('pointermove', event => {
    if (reduced.matches || !(event instanceof PointerEvent) || event.pointerType !== 'mouse') return;
    const box = scene.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    scene.style.setProperty('--scene-x', `${-y * 5}deg`);
    scene.style.setProperty('--scene-y', `${x * 6}deg`);
  }, { passive: true });
  root.querySelector('.scene-window')?.addEventListener('pointerleave', () => {
    scene.style.removeProperty('--scene-x');
    scene.style.removeProperty('--scene-y');
  });

  if (playing) elapsed = phases[active].duration * 0.45;
  show(active);
  sync();
  controls.hidden = false;
}

function mountScrollTrace(root: HTMLElement): void {
  const steps = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-trace-step]'));
  const panels = Array.from(root.querySelectorAll<HTMLElement>('[data-trace-panel]'));
  const progress = Array.from(root.querySelectorAll<HTMLElement>('.scroll-trace > span'));
  const result = root.querySelector<HTMLElement>('[data-trace-result]')!;
  const results: Record<string, string> = { analyze: 'Loaded example schema', identify: before, improve: after };
  let frame = 0;
  let visible = false;
  let selected = false;

  function show(key: string, announce: boolean): void {
    result.setAttribute('aria-live', announce ? 'polite' : 'off');
    result.textContent = results[key];
    for (const button of steps) button.setAttribute('aria-pressed', String(button.dataset.traceStep === key));
    for (const panel of panels) panel.hidden = panel.dataset.tracePanel !== key;
  }

  function onScroll(): void {
    if (visible && !reduced.matches && !frame) {
      frame = requestAnimationFrame(() => {
        const bounds = root.getBoundingClientRect();
        const distance = Math.max(0, Math.min(1, (innerHeight * 0.9 - bounds.top) / (bounds.height + innerHeight * 0.42)));
        const count = Math.min(progress.length, Math.floor(distance * 7));
        progress.forEach((bar, index) => bar.classList.toggle('is-passed', index < count));
        if (!selected) {
          const active = Math.min(steps.length - 1, Math.floor(count / 2));
          const current = steps[active];
          if (current.getAttribute('aria-pressed') !== 'true') show(current.dataset.traceStep ?? 'analyze', false);
        }
        frame = 0;
      });
    }
  }

  for (const button of steps) {
    button.disabled = false;
    button.addEventListener('click', () => {
      selected = true;
      show(button.dataset.traceStep ?? 'analyze', true);
    });
  }
  new IntersectionObserver(entries => {
    visible = entries[0].isIntersecting;
    onScroll();
  }).observe(root);
  window.addEventListener('scroll', onScroll, { passive: true });
}

const instrument = document.querySelector<HTMLElement>('.instrument');
if (instrument) mountInstrument(instrument);
const story = document.querySelector<HTMLElement>('[data-scroll-trace]');
if (story) mountScrollTrace(story);

const animate = new IntersectionObserver(entries => {
  for (const entry of entries) entry.target.classList.toggle('is-in-view', entry.isIntersecting);
}, { threshold: 0.1 });
document.querySelectorAll('[data-animate-in-view]').forEach(node => animate.observe(node));
