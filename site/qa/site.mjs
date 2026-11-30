import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [address, output, mode = 'browser'] = process.argv.slice(2);
if (!address || !output || !['browser', 'iteration', 'motion', 'lighthouse', 'lab', 'lab-lighthouse'].includes(mode)) {
  console.error('Usage: node site/qa/site.mjs LOCAL_URL OUTPUT_DIRECTORY [browser|iteration|motion|lighthouse|lab|lab-lighthouse]');
  process.exit(2);
}

const baseUrl = new URL(address.endsWith('/') ? address : `${address}/`);
const outputDirectory = resolve(output);
const routes = [
  { name: 'home', path: '' },
  { name: 'playground', path: 'playground/' },
  { name: 'recovery', path: 'recovery/' },
  { name: 'research', path: 'research/' },
  { name: 'rules', path: 'rules/' },
  { name: 'docs', path: 'docs/' },
  { name: 'changelog', path: 'changelog/' },
];
const labRoutes = routes.filter(({ name }) => ['playground', 'recovery'].includes(name));
const viewports = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
];
const homeSections = [
  ['hero', '.instrument'],
  ['problem', '.problem-section'],
  ['how-it-works', '.trace-section'],
  ['playground', '#playground'],
  ['recovery', '#recovery'],
  ['compatibility', '.compat-section'],
  ['capabilities', '.capability-set'],
  ['evidence', '.evidence-band'],
  ['workflow', '.pipeline-code'],
  ['open-source', '.source-section'],
  ['get-started', '.end-band'],
];

function dependencies() {
  const local = createRequire(import.meta.url);
  const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
  const paths = [import.meta.dirname, globalRoot];
  if (process.env.SITE_QA_ROOT) paths.unshift(resolve(process.env.SITE_QA_ROOT));
  const playwrightPath = local.resolve('playwright', { paths });
  const lighthouseDirectory = join(globalRoot, 'lighthouse');
  const axePath = process.env.AXE_FILE || local.resolve('axe-core/axe.min.js', {
    paths: [import.meta.dirname, lighthouseDirectory],
  });
  return { playwright: local(playwrightPath), axePath };
}

function observePage(context, page) {
  const errors = [];
  const warnings = [];
  const externalRequests = new Set();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
    if (message.type() === 'warning') warnings.push(message.text());
  });
  context.on('request', (request) => {
    const url = new URL(request.url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== baseUrl.origin) {
      externalRequests.add(url.href);
    }
  });
  context.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText;
    // Browsers can cancel speculative image and font fetches during a real navigation.
    if (reason?.includes('ERR_ABORTED') && ['image', 'font'].includes(request.resourceType())) return;
    errors.push(`${reason} ${request.url()}`);
  });
  context.on('response', (response) => {
    if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`);
  });
  return { errors, warnings, externalRequests };
}

async function checkHero(page, sectionScreenshot) {
  const scene = page.locator('.signal-scene');
  const status = page.locator('[data-hero-status]');
  assert.equal(await scene.isVisible(), true, 'The communication map renders');
  const snapshots = [];
  for (const stage of ['request', 'diagnose', 'verify']) {
    const button = page.locator(`[data-hero-jump="${stage}"]`);
    await button.focus();
    await page.keyboard.press('Enter');
    assert.equal(await button.getAttribute('aria-pressed'), 'true', `Hero selects ${stage} by keyboard`);
    snapshots.push((await status.innerText()).trim());
    if (sectionScreenshot) {
      await page.locator('.instrument').screenshot({
        path: sectionScreenshot(stage), animations: 'disabled', caret: 'hide',
      });
    }
  }
  assert.match(snapshots[0], /tools\/list/i, 'Request shows the MCP schema-list request');
  assert.match(snapshots[1], /no-required-false/i, 'Diagnose shows an actual schema rule');
  assert.match(snapshots[2], /no findings/i, 'Verify shows the corrected fixture result');
  return snapshots;
}

async function checkStory(page) {
  const snapshots = [];
  for (const step of ['analyze', 'identify', 'improve']) {
    const button = page.locator(`[data-trace-step="${step}"]`);
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true', `Code journey selects ${step}`);
    snapshots.push((await page.locator('.trace-output').innerText()).trim());
  }
  assert.equal(new Set(snapshots).size, 3, 'Analyze, Identify, Improve each reveal a different source/result');
  return snapshots;
}

async function checkCompatibility(page) {
  const select = page.locator('#matrix-client');
  const table = page.locator('.compat-table');
  assert.equal(await table.isVisible(), true, 'A semantic compatibility table is present');
  const options = await select.locator('option').count();
  const initial = (await table.innerText()).trim();
  assert.ok(options >= 8, 'The matrix offers the supported client profiles');
  await select.selectOption('openai');
  assert.equal(await select.inputValue(), 'openai');
  const after = (await table.innerText()).trim();
  const reasons = await page.locator('.matrix-reasons').innerText();
  assert.ok(initial && after && reasons.trim(), 'Matrix explains the current profile');
  return { options, filter: 'openai', after, reasons };
}

async function checkPlayground(page, browserName) {
  const input = page.locator('#schema-input');
  const run = page.locator('#lint-run');
  const status = page.locator('#lint-status');
  const error = page.locator('#lint-error');
  const rules = page.locator('#lint-diagnostics [data-rule-id]');

  await page.locator('[data-lint-sample="broken"]').click();
  const broken = await input.inputValue();
  assert.equal(await status.innerText(), '1 error · 2 warnings');
  assert.deepEqual(await rules.evaluateAll((nodes) => nodes.map((node) => node.dataset.ruleId).sort()), [
    'description-exists', 'no-required-false', 'openai/no-additional-properties',
  ], 'Broken sample shows each engine diagnostic');
  assert.match(await run.innerText(), /analyze/i);
  const first = rules.first();
  const explanation = first.locator('summary');
  await explanation.focus();
  await page.keyboard.press('Enter');
  assert.equal(await first.locator('details').getAttribute('open'), '', 'Rule explanations open from the keyboard');
  assert.ok((await first.locator('details p').first().innerText()).trim());
  await first.locator('[data-show-source]').click();
  await page.locator('.demo-editor[data-highlight-line]').waitFor();
  const selection = await input.evaluate((element) => ({
    start: element.selectionStart, end: element.selectionEnd,
    content: element.value.slice(element.selectionStart, element.selectionEnd),
  }));
  assert.match(selection.content, /required.*false/, 'The source action selects the affected range');
  assert.equal(await input.evaluate((element) => document.activeElement === element), true, 'Source action places focus in the editor');

  const copy = page.locator('#lint-copy');
  await copy.click();
  await page.waitForFunction(() => /copied|selected/i.test(document.querySelector('#lint-copy')?.textContent ?? '')
    || /copied|selected/i.test(document.querySelector('#lint-editor-announcement')?.textContent ?? ''));
  if (browserName === 'chromium') {
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), broken, 'Copy JSON copies the exact editor source');
  }

  await input.fill('{');
  await run.focus();
  await page.keyboard.press('Enter');
  await error.waitFor({ state: 'visible' });
  assert.match(await error.innerText(), /json/i);

  await input.fill('{"tools":[null]}');
  await run.click();
  await error.waitFor({ state: 'visible' });
  assert.match(await error.innerText(), /Tool 1/i);

  await input.fill(' '.repeat(100_001));
  await run.click();
  await error.waitFor({ state: 'visible' });
  assert.match(await error.innerText(), /100[,.]000/);

  const [customTool] = JSON.parse(broken);
  customTool.inputSchema.additionalProperties = false;
  await input.fill(JSON.stringify({ tools: [customTool] }));
  await input.press('Control+Enter');
  await page.waitForFunction(() => document.querySelector('#lint-status')?.textContent === '1 error · 1 warning');
  assert.equal(await error.isVisible(), false, 'Valid input clears the previous error');
  assert.equal(await rules.count(), 2, 'Custom JSON uses the Worker');

  await page.locator('[data-lint-sample="fixed"]').click();
  assert.notEqual(await input.inputValue(), broken, 'Fixed sample replaces the editable schema');
  assert.equal(await rules.count(), 0, 'Fixed sample produces no engine diagnostics');
  const comparison = page.locator('#lint-comparison');
  assert.equal(await comparison.isVisible(), true, 'Distinct runs expose a comparison');
  const diff = comparison.locator('details');
  await diff.locator('summary').click();
  assert.equal(await diff.getAttribute('open'), '', 'Changed lines can be reviewed');
  assert.match(await diff.innerText(), /additionalProperties|description|required/);

  const [fixedTool] = JSON.parse(await input.inputValue());
  await input.fill(JSON.stringify(fixedTool.inputSchema));
  await run.click();
  await page.waitForFunction(() => document.querySelector('#lint-status')?.textContent === 'No findings');
  assert.equal(await rules.count(), 0, 'A standalone JSON Schema runs through the Worker');
  return { selectedSource: selection, checks: ['sample diagnostics', 'keyboard explanation', 'source range', 'copy JSON', 'invalid JSON', 'invalid tool', 'input limit', 'Worker', 'before/after diff', 'standalone schema'] };
}

async function checkRecovery(page) {
  const findings = page.locator('#recovery-findings [data-recovery-rule]');
  const outcome = page.locator('#recovery-outcome');
  const scenarios = [
    { name: 'ambiguous', summary: '1 recovery error', rules: ['recover/names-tool'] },
    { name: 'actionable', summary: 'No recovery findings', rules: [] },
    { name: 'blocked', summary: '2 recovery errors', rules: ['recover/agent-reachable', 'recover/names-tool'] },
    { name: 'unknown', summary: '1 recovery error · 1 recovery warning', rules: ['recover/bounded-hang', 'recover/unknown-state'] },
  ];
  const checks = [];
  for (const scenario of scenarios) {
    const button = page.locator(`[data-recovery-case="${scenario.name}"]`);
    await button.focus();
    await page.keyboard.press('Enter');
    assert.equal(await button.getAttribute('aria-pressed'), 'true', `${scenario.name} is selected`);
    const summary = (await outcome.innerText()).trim();
    assert.equal(summary, scenario.summary, `${scenario.name}: the visible result is the scorer result`);
    assert.ok((await page.locator('#recovery-response').innerText()).trim(), 'The tool reply is visible');
    assert.deepEqual(await findings.evaluateAll((nodes) => nodes.map((node) => node.dataset.recoveryRule).sort()),
      scenario.rules, `${scenario.name}: each scorer finding is listed`);
    const branch = page.locator('[data-recovery-branch][aria-current="step"]');
    assert.equal(await branch.count(), 1, 'A single illustrative route is active');
    checks.push({ ...scenario, summary, branch: await branch.getAttribute('data-recovery-branch') });
  }
  assert.ok(new Set(checks.map(({ branch }) => branch)).size >= 3, 'Scenarios show different decision paths');
  return checks;
}

async function checkHomeActions(page, browserName) {
  const command = await page.locator('#quick-command').textContent();
  const copyButton = page.locator('#copy-quick-command');
  const copyStatus = page.locator('#copy-status');
  await copyButton.click();
  await page.waitForFunction(() => document.querySelector('#copy-status')?.textContent?.trim());
  if (browserName === 'chromium') {
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), command);
  } else if (/select/i.test(await copyStatus.textContent())) {
    assert.equal(await page.evaluate(() => window.getSelection()?.toString()), command);
  }
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('link', { name: /download sample/i }).click();
  const download = await downloadEvent;
  assert.equal(download.suggestedFilename(), 'tools.json');
  const sample = JSON.parse(await readFile(await download.path(), 'utf8'));
  const tools = Array.isArray(sample) ? sample : sample.tools;
  assert.ok(tools.length && tools.every(({ name, inputSchema }) => name && inputSchema));

  const workflowCopy = page.locator('.pipeline-code button').first();
  await workflowCopy.click();
  await page.waitForFunction((control) => /copied|selected/i.test(control.textContent ?? ''), await workflowCopy.elementHandle());
  if (browserName === 'chromium') {
    const code = await page.locator('.pipeline-code code').first().textContent();
    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(clipboard.trim(), code.trim(), 'Workflow copy matches the rendered release example');
  }

  const playground = page.getByRole('link', { name: 'Try the playground' }).first();
  await playground.click();
  await page.locator('#schema-input').waitFor();
  assert.equal(new URL(page.url()).origin, baseUrl.origin, 'Hero CTA reaches a local working Playground');
  return ['copy command', 'download valid JSON', 'copy CI workflow', 'hero CTA'];
}

async function checkSkipLink(page) {
  await page.keyboard.press('Tab');
  const first = page.locator(':focus');
  assert.match(await first.innerText(), /skip to content/i, 'The first tab stop skips navigation');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('main:focus').count(), 1, 'The skip link moves focus to main');
  return 'keyboard skip link';
}

async function checkReferenceActions(page, route, browserName) {
  if (route === 'rules') {
    const filter = page.locator('#rule-query');
    const rules = page.locator('[data-rules-list] > li');
    const count = await rules.count();
    assert.ok(count > 10, 'Rule entries are rendered at build time');
    await filter.fill('no-required-false');
    assert.equal(await rules.filter({ visible: true }).count(), 1, 'Query narrows the catalogue');
    const result = rules.filter({ visible: true });
    await result.locator('summary').click();
    assert.equal(await result.locator('details').getAttribute('open'), '', 'Rule guidance expands');
    assert.match(await result.innerText(), /no-required-false|example/i);
    await filter.fill('not-a-real-mcp-rule');
    assert.equal(await rules.filter({ visible: true }).count(), 0, 'Unknown search shows no results');
    assert.equal(await page.locator('[data-rules-empty]').isVisible(), true);
    await filter.fill('');
    await page.locator('#rule-severity').selectOption('error');
    const errorCount = await rules.filter({ visible: true }).count();
    assert.ok(errorCount > 0 && errorCount < count, 'Severity filter exposes a proper subset');
    await page.locator('#rule-client').selectOption('openai');
    assert.ok(await rules.filter({ visible: true }).count() > 0, 'Client filter intersects severity');
    return { count, errorCount, checks: ['rule search', 'rule details', 'empty search', 'severity', 'client profile'] };
  }

  const sectionNav = page.getByRole('navigation', { name: 'On this page' });
  if (await sectionNav.count()) {
    const first = sectionNav.getByRole('link').first();
    const anchor = await first.getAttribute('href');
    await first.click();
    assert.equal(new URL(page.url()).hash, anchor, `${route}: section navigation reaches a real target`);
  }
  if (route === 'research') {
    const results = page.locator('#results');
    assert.match(await results.innerText(), /1 error, 2 warnings/i, 'Research reports the measured schema example');
    return ['table of contents', 'published fixture results'];
  }
  if (route === 'changelog') {
    assert.match(await page.locator('main').innerText(), /1\.0\.4/, 'Changelog includes the released version');
    return ['released changelog renders statically'];
  }

  const copyButtons = await page.locator('.doc-copy').all();
  assert.ok(copyButtons.length > 0, 'Documentation has working copy controls');
  for (const button of copyButtons) {
    const code = await button.evaluate((element) => element.closest('figure')?.querySelector('pre code')?.textContent);
    assert.ok(code?.trim(), 'Each adjacent code sample is real text');
    await button.click();
    await page.waitForFunction((control) => /copied|selected/i.test(control.textContent ?? ''), await button.elementHandle());
    if (browserName === 'chromium') {
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), code);
    }
  }
  return ['table of contents', `${copyButtons.length} documentation copy controls`];
}

async function getMetadata(page) {
  return page.evaluate(() => ({
    canonical: document.querySelector('link[rel="canonical"]')?.href,
    description: document.querySelector('meta[name="description"]')?.content,
    openGraphImage: document.querySelector('meta[property="og:image"]')?.content,
    ids: [...document.querySelectorAll('[id]')].map(({ id }) => id),
    links: [...document.querySelectorAll('a[href]')].map((link) => ({
      href: link.href, download: link.hasAttribute('download'),
    })),
  }));
}

async function getLayout(page) {
  return page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    scrollWidth: document.scrollingElement.scrollWidth,
    height: document.scrollingElement.scrollHeight,
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    color: getComputedStyle(document.body).color,
    background: getComputedStyle(document.documentElement).backgroundColor,
  }));
}

async function auditBrowserPage(browserName, browser, route, viewport, axePath, screenshots, iteration) {
  const key = `${browserName}-${route.name}-${viewport.width}`;
  const context = await browser.newContext({
    viewport,
    reducedMotion: 'reduce',
    isMobile: viewport.width <= 768,
    hasTouch: viewport.width <= 768,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5500);
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { errors, warnings, externalRequests } = observePage(context, page);
  const result = { key, failures: [], interactions: {}, screenshots: [] };
  try {
    const response = await page.goto(new URL(route.path, baseUrl).href, { waitUntil: 'load' });
    assert.equal(response?.status(), 200, `${key} returns HTTP 200`);
    await page.evaluate(async () => { await document.fonts.ready; });
    const heading = page.locator('main h1');
    assert.equal(await heading.count(), 1, `${key} has one main heading`);
    result.pageTitle = await page.title();
    result.mainHeading = await heading.innerText();
    result.layout = await getLayout(page);
    result.metadata = await getMetadata(page);

    // Save the first screen, including the natural header and primary CTA.
    const screenshot = join(screenshots, `${key}.png`);
    await page.screenshot({ path: screenshot, animations: 'disabled', caret: 'hide' });
    result.screenshots.push(screenshot);
    const captureFullPage = browserName === 'chromium' && [1440, 390].includes(viewport.width);
    if (captureFullPage) {
      const full = join(screenshots, `${key}-full.png`);
      await page.screenshot({ path: full, fullPage: true, animations: 'disabled', caret: 'hide' });
      result.screenshots.push(full);
    }

    await page.addScriptTag({ path: axePath });
    const { violations, testEngine } = await page.evaluate(() => window.axe.run());
    result.axe = {
      version: testEngine.version,
      violations: violations.map(({ id, impact, help, nodes }) => ({
        id, impact, help,
        nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
      })),
    };
    const check = async (name, run) => {
      try {
        result.interactions[name] = await run();
      } catch (error) {
        result.failures.push(`${name}: ${error.message}`);
      }
    };

    if (viewport.width === 1440) await check('skip', () => checkSkipLink(page));
    if (route.name === 'home' && !iteration) {
      const sectionScreenshot = captureFullPage
        ? (stage) => join(screenshots, `${key}-hero-${stage}.png`)
        : undefined;
      await check('hero', () => checkHero(page, sectionScreenshot));
    }
    if ([1440, 390].includes(viewport.width)) {
      if (route.name === 'home') {
        if (captureFullPage) {
          for (const [name, selector] of homeSections) {
            const section = page.locator(selector);
            if (iteration && await section.count() !== 1) continue;
            await check(`section ${name}`, async () => {
              const path = join(screenshots, `${key}-section-${name}.png`);
              await section.screenshot({ path, animations: 'disabled', caret: 'hide' });
              result.screenshots.push(path);
              return path;
            });
          }
        }
        if (!iteration) {
          await check('story', () => checkStory(page));
          await check('compatibility', () => checkCompatibility(page));
          await check('embedded playground', () => checkPlayground(page, browserName));
          await check('embedded recovery', () => checkRecovery(page));
          await check('home actions', () => checkHomeActions(page, browserName));
        }
      } else if (route.name === 'playground') {
        await check('playground', () => checkPlayground(page, browserName));
      } else if (route.name === 'recovery') {
        await check('recovery', () => checkRecovery(page));
      } else {
        await check('reference', () => checkReferenceActions(page, route.name, browserName));
      }
    }
  } catch (error) {
    result.failures.push(error.message);
  } finally {
    result.errors = errors;
    result.warnings = warnings;
    result.externalRequests = [...externalRequests];
    await context.close();
  }
  return result;
}

async function checkMotion(playwright, screenshots) {
  const browser = await playwright.chromium.launch();
  try {
    const read = (page) => page.locator('[data-hero-status]').innerText();
    const waitForChange = async (page, previous) => {
      await page.waitForFunction((value) => document.querySelector('[data-hero-status]')?.innerText !== value, previous, { timeout: 10_000 });
    };

    const waitForPlayback = (page, state) => page.waitForFunction(
      (expected) => document.querySelector('.instrument')?.dataset.tracePlayback === expected, state,
    );

    const normal = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
    normal.setDefaultTimeout(8000);
    await normal.goto(baseUrl.href, { waitUntil: 'load' });
    await waitForPlayback(normal, 'running');
    const before = await read(normal);
    await waitForChange(normal, before);
    const autoplay = await read(normal);
    const cycle = await normal.locator('.instrument').evaluate((instrument) => new Promise((resolve, reject) => {
      const stages = [Number(instrument.dataset.traceStep)];
      const timeout = window.setTimeout(() => {
        observer.disconnect();
        reject(new Error(`Trace stopped at stages ${stages.join(', ')}`));
      }, 32_000);
      const observer = new MutationObserver(() => {
        const stage = Number(instrument.dataset.traceStep);
        if (stages.at(-1) !== stage) stages.push(stage);
        if (stages.length === 10) {
          window.clearTimeout(timeout);
          observer.disconnect();
          resolve(stages);
        }
      });
      observer.observe(instrument, { attributes: true, attributeFilter: ['data-trace-step'] });
    }), undefined, { timeout: 35_000 });
    assert.equal(new Set(cycle.slice(0, -1)).size, 9, 'The automatic trace reaches all nine stages');
    assert.equal(cycle[0], cycle.at(-1), 'The trace restarts its cycle');

    const pause = normal.locator('[data-hero-pause]');
    await pause.click();
    await waitForPlayback(normal, 'paused');
    const paused = await read(normal);
    await normal.waitForTimeout(2900);
    assert.equal(await read(normal), paused, 'Hero pause stops visible stage updates');

    await pause.click();
    await waitForChange(normal, paused);
    await normal.locator('.evidence-band').scrollIntoViewIfNeeded();
    await waitForPlayback(normal, 'offscreen');
    const offscreen = await read(normal);
    await normal.waitForTimeout(650);
    assert.equal(await read(normal), offscreen, 'Hero stops advancing outside the viewport');

    const progress = normal.locator('.scroll-trace span.is-passed');
    await normal.evaluate(() => window.scrollTo({
      top: window.scrollY + document.querySelector('[data-scroll-trace]').getBoundingClientRect().top - window.innerHeight * 0.65,
      behavior: 'instant',
    }));
    await normal.waitForFunction(() => document.querySelector('.scroll-trace .is-passed'));
    const progressStart = await progress.count();
    await normal.evaluate(() => window.scrollBy({ top: window.innerHeight * 0.5, behavior: 'instant' }));
    await normal.waitForFunction((count) => document.querySelectorAll('.scroll-trace .is-passed').length > count, progressStart);
    const progressEnd = await progress.count();
    await normal.close();

    const reduced = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    reduced.setDefaultTimeout(8000);
    await reduced.goto(baseUrl.href, { waitUntil: 'load' });
    await waitForPlayback(reduced, 'reduced');
    const initial = await read(reduced);
    await reduced.waitForTimeout(2900);
    assert.equal(await read(reduced), initial, 'Reduced motion does not auto-advance the hero');
    const activeAnimations = await reduced.locator('.instrument').evaluate((element) =>
      element.getAnimations({ subtree: true }).filter((animation) => animation.playState === 'running').length);
    assert.equal(activeAnimations, 0, 'Reduced motion stops the visual animation');
    await reduced.locator('[data-hero-jump="verify"]').click();
    const manual = await read(reduced);
    assert.ok(manual.trim() && manual !== initial, 'The trace can still be inspected manually with reduced motion');
    await reduced.close();

    const noScript = await browser.newPage({ javascriptEnabled: false, viewport: { width: 390, height: 844 } });
    for (const route of routes) {
      const response = await noScript.goto(new URL(route.path, baseUrl).href);
      assert.equal(response?.status(), 200);
      assert.equal(await noScript.locator('main h1').isVisible(), true, `${route.name}: meaningful heading without JavaScript`);
    }
    await noScript.goto(baseUrl.href);
    assert.equal(await noScript.locator('.signal-scene').isVisible(), true);
    assert.ok((await read(noScript)).trim(), 'An informative trace readout is visible without JavaScript');
    await noScript.screenshot({
      path: join(screenshots, 'chromium-home-390-no-js.png'), animations: 'disabled', caret: 'hide',
    });
    return { normal: { before, autoplay, cycle, paused, offscreen, scrollTrace: [progressStart, progressEnd] }, reduced: { initial, manual, activeAnimations }, noScript: routes.map(({ path }) => path || '/') };
  } finally {
    await browser.close();
  }
}

async function checkLegacyRoute(playwright) {
  const path = new URL('evidence/', baseUrl);
  const target = new URL('research/', baseUrl);
  const raw = await fetch(path, { redirect: 'manual' });
  if (raw.status >= 300 && raw.status < 400) {
    assert.equal(new URL(raw.headers.get('location'), path).pathname, target.pathname);
    return { status: raw.status, target: target.pathname };
  }
  const html = await raw.text();
  assert.equal(raw.status, 200);
  assert.match(html, /name="robots" content="noindex(?:[, ]+follow)?"/i, 'Legacy HTML is marked noindex');
  const browser = await playwright.chromium.launch();
  try {
    const page = await browser.newPage({ javascriptEnabled: false });
    await page.goto(path.href, { waitUntil: 'domcontentloaded' });
    if (new URL(page.url()).pathname !== target.pathname) {
      await page.waitForURL(target.href, { timeout: 2000 }).catch(async () => {
        await page.getByRole('link', { name: 'Open the MCP-Lint research page' }).click();
        await page.waitForURL(target.href);
      });
    }
    assert.equal(new URL(page.url()).pathname, target.pathname);
    return { status: raw.status, target: target.pathname };
  } finally {
    await browser.close();
  }
}

async function checkMetadata(runs) {
  const inspected = runs.filter(({ key, metadata }) => key.endsWith('-1440') && metadata);
  assert.equal(inspected.length, routes.length, 'Metadata recorded for every public route');
  const robots = await fetch(new URL('robots.txt', baseUrl));
  const sitemap = await fetch(new URL('sitemap.xml', baseUrl));
  assert.equal(robots.status, 200);
  assert.equal(sitemap.status, 200);
  assert.match(await robots.text(), /^Sitemap:\s*https:\/\/.+\/sitemap\.xml/m);
  const sitemapText = await sitemap.text();
  assert.ok(!sitemapText.includes('/evidence/'), 'Legacy evidence is absent from the canonical sitemap');
  const pageTitles = new Set(inspected.map(({ pageTitle }) => pageTitle));
  const descriptions = new Set(inspected.map(({ metadata }) => metadata.description));
  assert.equal(pageTitles.size, routes.length, 'Unique titles');
  assert.equal(descriptions.size, routes.length, 'Unique descriptions');

  const documents = new Map(routes.map(({ name, path }) => [
    new URL(path, baseUrl).pathname,
    inspected.find(({ key }) => key === `chromium-${name}-1440`),
  ]));
  const ogImages = new Set();
  for (const { key, metadata } of inspected) {
    assert.ok(metadata.canonical?.startsWith('https://'), `${key}: HTTPS canonical`);
    assert.ok(metadata.description, `${key}: meta description`);
    assert.ok(sitemapText.includes(`<loc>${metadata.canonical}</loc>`), `${key}: sitemap includes its canonical`);
    assert.equal(new Set(metadata.ids).size, metadata.ids.length, `${key}: DOM IDs are unique`);
    ogImages.add(new URL(metadata.openGraphImage).pathname);
    for (const { href, download } of metadata.links) {
      const target = new URL(href);
      if (target.origin !== baseUrl.origin || download) continue;
      const document = documents.get(target.pathname);
      assert.ok(document, `${href}: internal route is available`);
      if (target.hash) {
        assert.ok(document.metadata.ids.includes(decodeURIComponent(target.hash.slice(1))), `${href}: internal target exists`);
      }
    }
  }
  for (const image of ogImages) {
    const response = await fetch(new URL(image.replace(/^\//, ''), baseUrl));
    assert.equal(response.status, 200, `${image}: Open Graph image is served`);
    assert.match(response.headers.get('content-type') ?? '', /^image\//);
  }
  return inspected.map(({ key, metadata }) => ({ key, canonical: metadata.canonical }));
}

async function checkLabFallback(playwright, screenshots) {
  const profile = await mkdtemp(join(tmpdir(), 'mcp-lint-no-js-'));
  let context;
  try {
    // Disabling script execution through Playwright does not change how the browser parses noscript.
    // Set Chrome's JavaScript content policy before navigation in a throwaway profile.
    await mkdir(join(profile, 'Default'));
    await writeFile(join(profile, 'Default', 'Preferences'), JSON.stringify({
      profile: { default_content_setting_values: { javascript: 2 } },
    }));
    context = await playwright.chromium.launchPersistentContext(profile, {
      channel: 'chrome',
      viewport: { width: 390, height: 844 },
    });
    const page = context.pages()[0];
    for (const route of labRoutes) {
      const response = await page.goto(new URL(route.path, baseUrl).href);
      assert.equal(response?.status(), 200);
      assert.equal(await page.locator('main h1').isVisible(), true);
      assert.equal(await page.locator('noscript .noscript-note').isVisible(), true, `${route.name}: fallback is visible`);
      const mount = page.locator(`#${route.name}-app`);
      assert.equal(await mount.evaluate((element) => element.getBoundingClientRect().height), 0, `${route.name}: the fallback is not pushed down by a placeholder`);
      await page.screenshot({ path: join(screenshots, `chrome-${route.name}-390-no-js.png`), animations: 'disabled' });
    }
    return { routes: labRoutes.map(({ path }) => path), viewport: 390 };
  } finally {
    try {
      await context?.close();
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
  }
}

async function runBrowserChecks(iteration = false, labs = false) {
  const { playwright, axePath } = dependencies();
  const screenshots = join(outputDirectory, 'screenshots');
  await mkdir(screenshots, { recursive: true });
  const runs = [];
  const trackers = [
    { name: 'chromium', widths: iteration ? viewports.filter(({ width }) => [390, 1440].includes(width)) : viewports },
    { name: 'webkit', widths: viewports.filter(({ width }) => iteration ? width === 390 : width <= 390) },
  ];
  const testedRoutes = iteration ? routes.slice(0, 1) : labs ? labRoutes : routes;
  for (const { name, widths } of trackers) {
    const browser = await playwright[name].launch();
    try {
      for (const viewport of widths) {
        for (const route of testedRoutes) {
          const result = await auditBrowserPage(name, browser, route, viewport, axePath, screenshots, iteration);
          result.browserVersion = browser.version();
          runs.push(result);
          const summary = [
            `${result.axe?.violations.length ?? '?'} axe violations`,
            `${result.errors.length} browser errors`,
            `${result.failures.length} test failures`,
          ];
          console.log(result.key, summary.join(', '));
          for (const failure of result.failures) console.error(`  ${failure.split('\n')[0]}`);
        }
      }
    } finally {
      await browser.close();
    }
  }
  await writeFile(join(outputDirectory, 'browser.json'), `${JSON.stringify(runs, null, 2)}\n`);
  const failures = runs.flatMap((run) => {
    const messages = [...run.failures, ...run.errors, ...run.warnings];
    if (run.layout?.scrollWidth > run.layout?.width + 1) messages.push(`Horizontal overflow ${run.layout.scrollWidth} > ${run.layout.width}`);
    if (run.externalRequests.length) messages.push('Unexpected external request');
    if (run.axe?.violations.length) messages.push(`Axe violations ${run.axe.violations.map(({ id }) => id).join(', ')}`);
    return messages.map((message) => `${run.key}: ${message.split('\n')[0]}`);
  });
  if (!iteration) {
    const extras = {};
    const checks = labs ? [['lab no-JS fallback', () => checkLabFallback(playwright, screenshots)]] : [
      ['metadata', () => checkMetadata(runs)],
      ['legacy', () => checkLegacyRoute(playwright)],
      ['motion', () => checkMotion(playwright, screenshots)],
    ];
    for (const [name, check] of checks) {
      try {
        extras[name] = await check();
        console.log(`${name}: passed`);
      } catch (error) {
        extras[name] = { failure: error.message };
        failures.push(`${name}: ${error.message.split('\n')[0]}`);
      }
    }
    await writeFile(join(outputDirectory, 'checks.json'), `${JSON.stringify(extras, null, 2)}\n`);
  }
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  }
}

async function runLighthouse(testedRoutes) {
  const directory = join(outputDirectory, 'lighthouse');
  await mkdir(directory, { recursive: true });
  const runs = [];
  for (const route of testedRoutes) {
    for (const preset of ['mobile', 'desktop']) {
      const url = new URL(route.path, baseUrl).href;
      const name = `${route.name}-${preset}`;
      const path = join(directory, `${name}.json`);
      const parameters = [
        url, '--chrome-flags=--headless --no-first-run --no-default-browser-check',
        '--only-categories=performance,accessibility,best-practices,seo',
        '--output=json', `--output-path=${path}`, '--quiet',
      ];
      if (preset === 'desktop') parameters.push('--preset=desktop');
      try {
        execFileSync('lighthouse', parameters, { stdio: 'inherit', timeout: 120_000 });
        const report = JSON.parse(await readFile(path, 'utf8'));
        assert.equal(report.runtimeError, undefined, `${name}: Lighthouse runtime error`);
        const scores = Object.fromEntries(Object.entries(report.categories)
          .map(([key, { score }]) => [key, Math.round(score * 100)]));
        const metrics = Object.fromEntries([
          'first-contentful-paint', 'largest-contentful-paint', 'speed-index',
          'total-blocking-time', 'cumulative-layout-shift',
        ].map((key) => [key, {
          display: report.audits[key]?.displayValue,
          value: report.audits[key]?.numericValue,
        }]));
        runs.push({ name, lighthouseVersion: report.lighthouseVersion, scores, metrics, path });
        console.log(name, scores);
      } catch (error) {
        runs.push({ name, path, failure: error.message });
        console.error(`${name}: ${error.message}`);
      }
      await writeFile(join(directory, 'scores.json'), `${JSON.stringify(runs, null, 2)}\n`);
    }
  }
  if (runs.some(({ failure }) => failure)) process.exitCode = 1;
}

if (mode === 'lighthouse' || mode === 'lab-lighthouse') {
  await runLighthouse(mode === 'lab-lighthouse' ? labRoutes : routes);
} else if (mode === 'motion') {
  const screenshots = join(outputDirectory, 'screenshots');
  await mkdir(screenshots, { recursive: true });
  const motion = await checkMotion(dependencies().playwright, screenshots);
  await writeFile(join(outputDirectory, 'motion.json'), `${JSON.stringify(motion, null, 2)}\n`);
  console.log('Motion, pause, offscreen, reduced motion, and no-JS checks passed');
} else {
  await runBrowserChecks(mode === 'iteration', mode === 'lab');
}
