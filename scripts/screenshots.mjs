// Real browser checks and evidence; no external requests or generated UI images.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import { serveOutput } from './serve.mjs';

const executablePath = process.env.CHROME_PATH ?? process.env.PUPPETEER_EXECUTABLE_PATH;
assert(executablePath, 'Set CHROME_PATH or PUPPETEER_EXECUTABLE_PATH to an installed Chrome.');
const snapshotPath = process.env.TOKENRADAR_SNAPSHOT ?? '/input/snapshot.json';
const build = spawnSync(process.execPath, ['main.ts', '--input', snapshotPath, '--output', 'out', '--data-only'], { encoding: 'utf8' });
assert.equal(build.status, 0, build.stderr);
const rows = JSON.parse(readFileSync('out/board.json', 'utf8')).rows;
const checks = [];
const errors = [];
const externalRequests = [];
const captures = [];
mkdirSync('screenshots', { recursive: true });
mkdirSync('docs', { recursive: true });
const { server, url } = await serveOutput();
let browser;

function pass(name) { checks.push(name); console.log(`PASS ${name}`); }
try {
  browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1200, deviceScaleFactor: 1 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.setRequestInterception(true);
  page.on('request', request => {
    const allowed = request.url().startsWith(new URL(url).origin + '/') || request.url().startsWith('file:');
    if (!allowed) externalRequests.push(request.url());
    void (allowed ? request.continue() : request.abort());
  });
  page.on('pageerror', error => errors.push(error.message));
  const slugs = () => page.$$eval('#protocol-rows tr', elements => elements.map(e => e.dataset.slug));
  const text = selector => page.$eval(selector, e => e.textContent);
  async function hash(value) {
    await page.evaluate(value => { location.hash = value; }, value);
    await page.waitForFunction(value => location.hash === value, {}, value);
    // A task boundary lets the hashchange route render and move keyboard focus.
    await page.evaluate(() => new Promise(requestAnimationFrame));
  }
  async function board() {
    await hash('#board');
    await page.waitForSelector('#board-view:not([hidden])');
  }
  async function capture(name, height = 1200) {
    await page.setViewport({ width: 1440, height, deviceScaleFactor: 1 });
    await page.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
    const bytes = await page.screenshot({ path: `screenshots/${name}`, type: 'png' });
    assert(bytes.length <= 524288, `${name} exceeds the screenshot cap.`);
    captures.push({ name, width: 1440, height, bytes: bytes.length });
  }
  await page.goto(url, { waitUntil: 'networkidle0' });
  assert.deepEqual(await slugs(), rows.slice(0, 15).map(r => r.slug));
  assert.match(await text('#coverage'), /40\/40/);
  assert.equal(await text('#result-count'), '196 of 196 protocols');
  pass('Rendered board agrees with board.json and covers the watchlist');
  await capture('1-board.png');

  const paged = [...await slugs()];
  while (!await page.$eval('#next-page', button => button.disabled)) {
    await page.click('#next-page');
    paged.push(...await slugs());
  }
  assert.deepEqual(paged, rows.map(r => r.slug));
  pass('Pagination exposes every ranked candidate exactly once');
  await board();
  await page.click('[data-sort="tvl_usd"]');
  assert.deepEqual(await slugs(), [...rows].sort((a, b) => b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug)).slice(0, 15).map(r => r.slug));
  await page.click('[data-sort="tvl_usd"]');
  assert.deepEqual(await slugs(), [...rows].sort((a, b) => a.tvl_usd - b.tvl_usd || a.slug.localeCompare(b.slug)).slice(0, 15).map(r => r.slug));
  assert.equal(await page.$eval('[data-sort="tvl_usd"]', e => e.parentElement.getAttribute('aria-sort')), 'ascending');
  await page.reload({ waitUntil: 'load' });
  assert.deepEqual(await slugs(), [...rows].sort((a, b) => a.tvl_usd - b.tvl_usd || a.slug.localeCompare(b.slug)).slice(0, 15).map(r => r.slug));
  pass('Both sort directions and sort deep links preserve global ranks');

  await board();
  await page.click('[data-scope="watchlist"]');
  assert.equal(await text('#result-count'), '40 of 196 protocols');
  assert.deepEqual(await slugs(), rows.filter(r => r.watchlist).slice(0, 15).map(r => r.slug));
  await page.click('[data-scope="early"]');
  await page.select('#chain-filter', 'Base');
  const filtered = rows.filter(r => !r.watchlist && r.tvl_usd < 50000000 && r.chains.includes('Base'));
  assert(filtered.length > 0);
  assert.deepEqual(await slugs(), filtered.slice(0, 15).map(r => r.slug));
  assert.equal(await text('#result-count'), `${filtered.length} of 196 protocols`);
  const filteredHash = await page.evaluate(() => location.hash);
  await capture('3-filtered.png');
  await page.select('#category-filter', 'Risk Curators');
  assert.deepEqual(await slugs(), filtered.filter(r => r.category === 'Risk Curators').slice(0, 15).map(r => r.slug));
  await page.click('#reset-filters');
  await page.select('#tvl-filter', '1000000000');
  assert.deepEqual(await slugs(), rows.filter(r => r.tvl_usd >= 1000000000).slice(0, 15).map(r => r.slug));
  pass('Watchlist, earlier candidates, chain, category and TVL filters compose');

  await hash(filteredHash);
  await page.reload({ waitUntil: 'load' });
  assert.equal(await page.$eval('#chain-filter', e => e.value), 'Base');
  assert.deepEqual(await slugs(), filtered.slice(0, 15).map(r => r.slug));
  await hash('#scope=watchlist');
  assert.equal(await page.$eval('#chain-filter', e => e.value), '');
  assert.equal(await text('#result-count'), '40 of 196 protocols');
  await board();
  assert.equal(await text('#result-count'), '196 of 196 protocols');
  pass('Shared links and browser history replace stale filter state');

  await page.type('#search', rows[0].name.toUpperCase());
  assert.deepEqual(await slugs(), [rows[0].slug]);
  await page.click('#reset-filters');
  await page.type('#search', 'no-such-protocol-987654321');
  assert.equal(await page.$eval('#empty-state', e => e.hidden), false);
  assert.equal(await text('#page-summary'), 'No matching protocols');
  await page.click('#empty-reset');
  assert.equal(await text('#result-count'), '196 of 196 protocols');
  pass('Search is case insensitive and empty results offer a working reset');

  await page.click(`[data-protocol="${rows[0].slug}"]`);
  await page.waitForSelector('#detail-view:not([hidden])');
  assert.equal(await text('#detail-title'), rows[0].name);
  assert.deepEqual(await page.$$eval('.farm-steps li', elements => elements.map(e => e.textContent)), rows[0].farm_steps);
  assert.equal(await page.$eval('.detail-metrics .primary-metric', e => e.textContent), await page.evaluate(() => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 }).format(window.RADAR.rows[0].implied_value_usd)));
  await capture('2-detail.png', 1440);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#board-view:not([hidden])');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.protocol), rows[0].slug);
  pass('Protocol details show the actual model and all six farm steps; Escape restores focus');

  // Exercise each farm category, plus recorded, excluded and unknown protocols.
  const detailSlugs = await page.evaluate(() => {
    const examples = new Map();
    for (const row of window.RADAR.rows) examples.set(row.category, row.slug);
    return [...examples.values(), window.RADAR.live[0].slug, window.RADAR.excluded[0].slug];
  });
  for (const slug of detailSlugs) {
    await hash(`#protocol=${encodeURIComponent(slug)}`);
    assert.equal(await page.$$eval('.farm-steps li', e => e.length), 6);
    assert(!/undefined|NaN|on null/.test(await text('#detail-view')));
  }
  await hash('#protocol=not-in-the-snapshot');
  assert.equal(await text('#detail-title'), 'Protocol not found.');
  await board();
  await page.click('[data-universe="recorded"]');
  assert.equal(await text('#result-count'), '416 of 416 protocols');
  assert.match(await text('#value-sort'), /Market cap/);
  assert.equal(await page.$eval('.scope-tabs', e => e.hidden), true);
  await page.click('[data-universe="excluded"]');
  assert.equal(await text('#result-count'), '146 of 146 protocols');
  pass(`Details render across ${detailSlugs.length} category/status examples; token records remain separate`);

  await page.click('#nav-method');
  await page.waitForSelector('#method-view:not([hidden])');
  await capture('4-model.png');
  await page.$eval('#model-scale', input => { input.value = '1.5'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  assert.equal(await text('#scale-output'), '1.50×');
  await page.click('[data-testid="model-apply"]');
  assert.match(await text('.model-state'), /recalculated/);
  await board();
  const changedValue = await page.$eval('.value-cell .value', e => e.textContent);
  const expectedValue = await page.evaluate(() => {
    const value = window.RadarEngine.buildRadar(window.SNAPSHOT, { valuation_scale: 1.5 }).rows[0].implied_value_usd;
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 }).format(value);
  });
  assert.equal(changedValue, expectedValue);
  assert.match(await text('#snapshot-label'), /Custom scenario/);
  await page.click('#nav-method');
  await page.waitForSelector('#reset-model');
  await page.click('#reset-model');
  await board();
  assert(!/Custom scenario/.test(await text('#snapshot-label')));
  assert.deepEqual(await slugs(), rows.slice(0, 15).map(r => r.slug));
  pass('Model controls recalculate the shared engine, label scenarios and restore submitted defaults');

  for (const [width, height] of [[375, 812], [844, 390], [768, 1024], [1024, 768]]) {
    await page.setViewport({ width, height });
    await board();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Board overflow at ${width}px`);
    for (const selector of ['#nav-method', '#nav-board']) {
      assert(await page.$eval(selector, e => e.getBoundingClientRect().width > 0), `Hidden navigation at ${width}px`);
    }
    await page.click('#nav-method');
    await page.waitForSelector('#method-view:not([hidden])');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Model overflow at ${width}px`);
    await hash(`#protocol=${rows[0].slug}`);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Detail overflow at ${width}px`);
  }
  pass('Phone, tablet and landscape layouts have usable navigation and no page overflow');

  await page.setViewport({ width: 1440, height: 1200 });
  await page.goto(pathToFileURL(resolve('out/dashboard/index.html')).href, { waitUntil: 'load' });
  assert.deepEqual(await slugs(), rows.slice(0, 15).map(r => r.slug));
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'skip');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
  assert.equal(errors.length, 0, errors.join('\n'));
  assert.equal(externalRequests.length, 0, 'Dashboard attempted an external request.');
  pass('file:// loading, keyboard skip link and reduced motion work with zero external requests or page errors');

  const report = { result: 'pass', chrome: await browser.version(), viewport_evidence: captures,
    ranked_rows: rows.length, watchlist: 40, checks, page_errors: errors, external_requests: externalRequests };
  writeFileSync('docs/browser-validation.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ result: report.result, checks: checks.length, screenshots: captures }, null, 2));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
