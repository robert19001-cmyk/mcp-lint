import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const [address, output, mode = 'browser'] = process.argv.slice(2);
if (!address || !output || !['browser', 'lighthouse'].includes(mode)) {
  console.error('Usage: node site/qa/site.mjs LOCAL_URL OUTPUT_DIRECTORY [browser|lighthouse]');
  process.exit(2);
}

const baseUrl = new URL(address.endsWith('/') ? address : `${address}/`);
const outputDirectory = resolve(output);
const routes = [
  { name: 'home', path: '' },
  { name: 'docs', path: 'docs/' },
  { name: 'evidence', path: 'evidence/' },
];
const viewports = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 568 },
];

function dependencies() {
  const local = createRequire(import.meta.url);
  const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
  const playwrightPath = local.resolve('playwright', { paths: [import.meta.dirname, globalRoot] });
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
  page.on('requestfailed', (request) => {
    errors.push(`${request.failure()?.errorText} ${request.url()}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`);
  });
  return { errors, warnings, externalRequests };
}

async function checkPlayground(page) {
  const input = page.locator('#schema-input');
  const run = page.locator('#lint-run');
  const status = page.locator('#lint-status');
  const error = page.locator('#lint-error');
  const rules = page.locator('#lint-diagnostics [data-rule-id]');

  await page.locator('[data-lint-sample="broken"]').click();
  const broken = await input.inputValue();
  assert.match(await status.innerText(), /2\s+errors\b/i);
  assert.match(await status.innerText(), /1\s+warning\b/i);
  assert.equal(await rules.count(), 3, 'Broken sample shows each engine diagnostic');
  const explanation = rules.first().locator('summary');
  await explanation.focus();
  await page.keyboard.press('Enter');
  assert.equal(await rules.first().locator('details').getAttribute('open'), '', 'Rule explanations can open from the keyboard');
  assert.ok((await rules.first().locator('details p').first().innerText()).trim(), 'The rule shows its explanation');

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
  assert.equal(await error.isVisible(), false, 'Valid input clears previous input errors');
  assert.equal(await rules.count(), 2, 'A custom tool list runs through the worker');

  await page.locator('[data-lint-sample="fixed"]').click();
  assert.notEqual(await input.inputValue(), broken, 'Fixed sample replaces the editable schema');
  assert.equal(await rules.count(), 0, 'Fixed sample produces no engine diagnostics');
  assert.equal(await page.locator('#lint-comparison').isVisible(), true, 'Distinct runs expose a before/after comparison');

  const [fixedTool] = JSON.parse(await input.inputValue());
  await input.fill(JSON.stringify(fixedTool.inputSchema));
  await run.click();
  await page.waitForFunction(() => document.querySelector('#lint-status')?.textContent === 'No findings');
  assert.equal(await rules.count(), 0, 'A standalone JSON Schema runs through the worker');

  return ['broken fixture', 'rule explanation', 'keyboard run', 'invalid JSON', 'invalid tool shape', 'input limit', 'custom tool list in worker', 'fixed fixture', 'comparison', 'standalone schema in worker'];
}

async function checkRecovery(page) {
  const findings = page.locator('#recovery-findings [data-recovery-rule]');
  const outcome = page.locator('#recovery-outcome');
  const scenarios = [
    { name: 'ambiguous', findings: 1, summary: '1 recovery error' },
    { name: 'actionable', findings: 0, summary: 'No recovery findings' },
    { name: 'blocked', findings: 2, summary: '2 recovery errors' },
  ];
  for (const scenario of scenarios) {
    const button = page.locator(`[data-recovery-case="${scenario.name}"]`);
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true', `${scenario.name} is selected`);
    assert.equal(await outcome.innerText(), scenario.summary, `${scenario.name} shows its recovery outcome`);
    assert.ok((await page.locator('#recovery-response').innerText()).trim(), `${scenario.name} shows an example response`);
    assert.equal(await findings.count(), scenario.findings, `${scenario.name} shows the expected heuristic findings`);
  }
  return scenarios.map(({ name }) => `recovery ${name}`);
}

async function checkHomeActions(page, browserName) {
  await page.getByRole('link', { name: 'Try the playground' }).click();
  assert.equal(new URL(page.url()).hash, '#playground');

  const command = await page.locator('#quick-command').textContent();
  const copyStatus = page.locator('#copy-status');
  await page.locator('#copy-quick-command').click();
  await page.waitForFunction(() => document.querySelector('#copy-status')?.textContent?.trim());
  if (browserName === 'chromium') {
    assert.equal(await copyStatus.textContent(), 'Command copied.');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), command);
  } else if (await copyStatus.textContent() !== 'Command copied.') {
    assert.equal(await copyStatus.textContent(), 'Copy the selected command manually.');
    assert.equal(await page.evaluate(() => window.getSelection()?.toString()), command);
  }

  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download sample JSON' }).click();
  const download = await downloadEvent;
  assert.equal(download.suggestedFilename(), 'tools.json');
  const sample = JSON.parse(await readFile(await download.path(), 'utf8'));
  const tools = Array.isArray(sample) ? sample : sample.tools;
  assert.ok(tools.length && tools.every(({ name, inputSchema }) => name && inputSchema));
  return ['hero link', 'copy command', 'download schema'];
}

async function checkSkipLink(page) {
  await page.keyboard.press('Tab');
  const first = page.locator(':focus');
  assert.match(await first.innerText(), /skip to content/i, 'The first tab stop is the skip link');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('main:focus').count(), 1, 'The skip link moves focus to main');
  return 'keyboard skip link';
}

async function checkReferenceActions(page, route, browserName) {
  const firstSection = page.getByRole('navigation', { name: 'On this page' }).getByRole('link').first();
  const anchor = await firstSection.getAttribute('href');
  await firstSection.click();
  assert.equal(new URL(page.url()).hash, anchor, `${route}: the table of contents reaches a section`);
  if (route === 'evidence') return ['table of contents'];

  const catalogue = page.locator('details.rule-catalogue');
  await catalogue.locator('summary').click();
  const ruleCount = await catalogue.locator('summary').textContent();
  const actual = await catalogue.locator('li').count();
  assert.ok(actual > 0 && ruleCount.includes(String(actual)), 'Catalogue label agrees with the generated list');
  assert.equal(await catalogue.locator('li').first().isVisible(), true, 'The rules are visible when the catalogue opens');

  const copyButtons = await page.locator('.doc-copy').all();
  assert.ok(copyButtons.length > 0, 'Documentation has buttons to copy code');
  for (const [index, button] of copyButtons.entries()) {
    const code = await button.evaluate((element) => element.closest('figure')?.querySelector('pre code')?.textContent);
    assert.ok(code?.trim(), 'Each copy button has a code sample');
    await button.click();
    await page.waitForFunction((index) => ['Copied', 'Selected'].includes(document.querySelectorAll('.doc-copy')[index]?.textContent), index);
    if (browserName === 'chromium') {
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), code);
    } else if (await button.textContent() === 'Selected') {
      assert.equal(await page.evaluate(() => window.getSelection()?.toString()), code);
    }
  }
  return ['table of contents', 'release rule catalogue', `${copyButtons.length} code copy buttons`];
}

async function auditBrowserPage(browserName, browser, route, viewport, axePath, screenshots) {
  const key = `${browserName}-${route.name}-${viewport.width}`;
  const context = await browser.newContext({
    viewport,
    reducedMotion: 'reduce',
    isMobile: viewport.width <= 768,
    hasTouch: viewport.width <= 768,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { errors, warnings, externalRequests } = observePage(context, page);
  try {
    const response = await page.goto(new URL(route.path, baseUrl).href, { waitUntil: 'load' });
    assert.equal(response?.status(), 200, `${key} must return HTTP 200`);
    await page.evaluate(async () => { await document.fonts.ready; });
    const heading = page.locator('main h1');
    assert.equal(await heading.count(), 1, `${key} must have one main heading`);
    const mainHeading = await heading.innerText();
    const layout = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      scrollWidth: document.scrollingElement.scrollWidth,
      height: document.scrollingElement.scrollHeight,
      brokenImages: Array.from(document.images)
        .filter((image) => image.complete && image.naturalWidth === 0)
        .map((image) => image.currentSrc || image.src),
    }));
    const screenshot = join(screenshots, `${key}.png`);
    await page.screenshot({ path: screenshot, animations: 'disabled', caret: 'hide' });
    if (browserName === 'chromium' && [1440, 390].includes(viewport.width)) {
      await page.screenshot({ path: join(screenshots, `${key}-full.png`), fullPage: true, animations: 'disabled', caret: 'hide' });
    }

    await page.addScriptTag({ path: axePath });
    const { violations, testEngine } = await page.evaluate(() => window.axe.run());
    const interactions = [];
    if (viewport.width === 1440) interactions.push(await checkSkipLink(page));
    if ([1440, 390].includes(viewport.width)) {
      if (route.name === 'home') {
        interactions.push(...await checkHomeActions(page, browserName), ...await checkPlayground(page), ...await checkRecovery(page));
      } else {
        interactions.push(...await checkReferenceActions(page, route.name, browserName));
      }
    }

    const metadata = await page.evaluate(() => ({
      canonical: document.querySelector('link[rel="canonical"]')?.href,
      description: document.querySelector('meta[name="description"]')?.content,
      openGraphImage: document.querySelector('meta[property="og:image"]')?.content,
      ids: [...document.querySelectorAll('[id]')].map(({ id }) => id),
      links: [...document.querySelectorAll('a[href]')].map((link) => ({ href: link.href, download: link.hasAttribute('download') })),
    }));
    if (viewport.width === 1440) {
      assert.ok(metadata.canonical?.startsWith('https://'), `${key}: HTTPS canonical`);
      assert.ok(metadata.description, `${key}: meta description`);
    }

    return {
      key,
      pageTitle: await page.title(),
      mainHeading,
      layout,
      metadata,
      screenshot,
      interactions,
      errors,
      warnings,
      externalRequests: [...externalRequests],
      axe: {
        version: testEngine.version,
        violations: violations.map(({ id, impact, help, nodes }) => ({
          id,
          impact,
          help,
          nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
        })),
      },
    };
  } finally {
    await context.close();
  }
}

async function runBrowserChecks() {
  const { playwright, axePath } = dependencies();
  const screenshots = join(outputDirectory, 'screenshots');
  await mkdir(screenshots, { recursive: true });
  const runs = [];
  const trackers = [
    { name: 'chromium', widths: viewports },
    { name: 'webkit', widths: viewports.filter(({ width }) => width <= 390) },
  ];
  for (const { name, widths } of trackers) {
    const browser = await playwright[name].launch();
    try {
      for (const viewport of widths) {
        for (const route of routes) {
          const result = await auditBrowserPage(name, browser, route, viewport, axePath, screenshots);
          runs.push(result);
          console.log(`${result.key}: ${result.axe.violations.length} axe violations, ${result.errors.length} browser errors`);
        }
      }
    } finally {
      await browser.close();
    }
  }
  await writeFile(join(outputDirectory, 'browser.json'), `${JSON.stringify(runs, null, 2)}\n`);

  assert.equal(new Set(runs.map(({ mainHeading }) => mainHeading)).size, routes.length, 'Each route must have distinct content');
  const inspected = runs.filter(({ key }) => key.endsWith('-1440'));
  const robots = await fetch(new URL('robots.txt', baseUrl));
  const sitemap = await fetch(new URL('sitemap.xml', baseUrl));
  assert.equal(robots.status, 200, 'robots.txt is served');
  assert.equal(sitemap.status, 200, 'sitemap.xml is served');
  assert.match(await robots.text(), /^Sitemap:\s*https:\/\/.+\/sitemap\.xml/m);
  const sitemapText = await sitemap.text();
  for (const { key, metadata } of inspected) {
    assert.ok(sitemapText.includes(`<loc>${metadata.canonical}</loc>`), `${key}: sitemap includes the canonical URL`);
    const image = new URL(metadata.openGraphImage);
    const response = await fetch(new URL(image.pathname.slice(1), baseUrl));
    assert.equal(response.status, 200, `${key}: Open Graph image is served`);
    assert.match(response.headers.get('content-type') ?? '', /^image\//, `${key}: Open Graph image is an image`);
  }
  const documents = new Map(routes.map(({ name, path }) => [new URL(path, baseUrl).pathname, inspected.find(({ key }) => key === `chromium-${name}-1440`)]));
  for (const { metadata: { links } } of inspected) {
    for (const { href, download } of links) {
      const target = new URL(href);
      if (target.origin !== baseUrl.origin || download) continue;
      const document = documents.get(target.pathname);
      assert.ok(document, `${href}: internal route is available`);
      if (target.hash) assert.ok(document.metadata.ids.includes(decodeURIComponent(target.hash.slice(1))), `${href}: internal target exists`);
    }
  }
  for (const run of runs) {
    assert.ok(run.layout.scrollWidth <= run.layout.width + 1, `${run.key}: horizontal overflow`);
    assert.deepEqual(run.layout.brokenImages, [], `${run.key}: broken images`);
    assert.deepEqual(run.errors, [], `${run.key}: request or browser errors`);
    assert.deepEqual(run.externalRequests, [], `${run.key}: external requests`);
    assert.deepEqual(run.axe.violations, [], `${run.key}: axe violations`);
  }
}

async function runLighthouse() {
  const directory = join(outputDirectory, 'lighthouse');
  await mkdir(directory, { recursive: true });
  const runs = [];
  for (const route of routes) {
    for (const preset of ['mobile', 'desktop']) {
      const url = new URL(route.path, baseUrl).href;
      const name = `${route.name}-${preset}`;
      const path = join(directory, `${name}.json`);
      const parameters = [
        url,
        '--chrome-flags=--headless --no-first-run --no-default-browser-check',
        '--only-categories=performance,accessibility,best-practices,seo',
        '--output=json',
        `--output-path=${path}`,
        '--quiet',
      ];
      if (preset === 'desktop') parameters.push('--preset=desktop');
      execFileSync('lighthouse', parameters, { stdio: 'inherit', timeout: 120_000 });
      const report = JSON.parse(await readFile(path, 'utf8'));
      assert.equal(report.runtimeError, undefined, `${name}: Lighthouse runtime error`);
      const scores = Object.fromEntries(Object.entries(report.categories)
        .map(([key, { score }]) => [key, Math.round(score * 100)]));
      const metrics = Object.fromEntries([
        'first-contentful-paint',
        'largest-contentful-paint',
        'speed-index',
        'total-blocking-time',
        'cumulative-layout-shift',
      ].map((key) => [key, report.audits[key]?.displayValue]));
      runs.push({ name, lighthouseVersion: report.lighthouseVersion, scores, metrics, path });
      console.log(name, scores);
    }
  }
  await writeFile(join(directory, 'scores.json'), `${JSON.stringify(runs, null, 2)}\n`);
}

await (mode === 'browser' ? runBrowserChecks() : runLighthouse());
