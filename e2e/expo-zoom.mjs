// Zoom test for the Expo app's web build, with real multi-touch. Usage: node e2e/expo-zoom.mjs [baseUrl] [screenshotDir]
import { chromium } from 'playwright';
import { join } from 'node:path';
const base = process.argv[2] ?? 'http://localhost:8081', out = process.argv[3] ?? '.';
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
const page = await ctx.newPage();
const errors = []; let fails = 0;
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const check = (name, ok, info = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', name, info); };
const vis = (l) => l.filter({ visible: true }).last();
const shown = () => vis(page.getByText(/^Showing /)).innerText();
const btn = (n) => vis(page.getByRole('button', { name: n, exact: true }));
const pause = () => page.waitForTimeout(250);
const cdp = await ctx.newCDPSession(page);
const svg = () => vis(page.locator('svg', { has: page.locator('text', { hasText: '8°' }) }));
const pts = (b, ...fx) => fx.map((f, id) => ({ x: b.x + b.width * f, y: b.y + 100, id }));
const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
async function gesture(from, to) {
  await svg().scrollIntoViewIfNeeded();
  const b = await svg().boundingBox();
  await touch('touchStart', pts(b, from[0])); 
  if (from.length > 1) await touch('touchStart', pts(b, ...from));
  for (let k = 1; k <= 10; k++) await touch('touchMove', pts(b, ...from.map((f, i) => f + ((to[i] - f) * k) / 10)));
  await touch('touchEnd', []); await pause();
}
try {
  await page.goto(base);
  await page.getByText('Get data from box').first().click({ timeout: 90000 });
  await page.getByText('80 hours').click();
  await page.getByText('Set start here').waitFor();
  const e0 = await shown(); await btn('Zoom in').click(); await pause();
  check('editor zooms', (await shown()) !== e0);
  await page.getByText('Save trip').click();
  await vis(page.getByText('Excursions', { exact: true })).waitFor(); await pause();
  const full = await shown();
  check('reset disabled at full view', await btn('Reset zoom').isDisabled());
  await gesture([0.4, 0.6], [0.2, 0.8]); const z1 = await shown();
  check('pinch zooms in', z1 !== full, z1);
  await gesture([0.4, 0.6], [0.2, 0.4]); const z2 = await shown();
  check('two fingers pan', z2 !== z1, z2);
  await page.screenshot({ path: join(out, 'zoom-pinch.png') });
  await gesture([0.3], [0.7]);
  check('one finger reads values, keeps zoom', (await shown()) === z2 && await vis(page.getByText(/^\d+\.\d°$/)).count() > 0);
  await gesture([0.1, 0.9], [0.45, 0.55]);
  check('pinch out returns to full view', (await shown()) === full, await shown());
  for (let i = 0; i < 12 && await btn('Zoom in').isEnabled(); i++) { await btn('Zoom in').click(); await pause(); }
  check('zoom in stops at a limit', await btn('Zoom in').isDisabled(), await shown());
  check('individual readings drawn', await svg().locator('circle').count() > 0, String(await svg().locator('circle').count()));
  await svg().scrollIntoViewIfNeeded(); await page.screenshot({ path: join(out, 'zoom-max.png') });
  const a = await shown(); await btn('Later').click(); await pause(); check('later button pans', (await shown()) !== a);
  await vis(page.getByText('Whole trip')).click(); await pause(); check('Whole trip resets a user zoom', (await shown()) === full);
  await vis(page.getByText(/^Up to/)).click(); await pause(); check('tapping an excursion zooms', (await shown()) !== full, await shown());
  const x = await shown(); await btn('Zoom out').click(); await pause(); check('can zoom out past it', (await shown()) !== x);
  await btn('Reset zoom').click(); await pause(); check('reset returns to the chosen view', (await shown()) === x);
  await svg().scrollIntoViewIfNeeded();
  check('no page errors', errors.length === 0, errors.join(' | ').slice(0, 500));
} catch (e) { fails++; console.log('FAIL', e.message.slice(0, 600)); console.log(errors.join('\n').slice(0, 800)); await page.screenshot({ path: join(out, 'zoom-fail.png') }); }
await browser.close();
process.exit(fails ? 1 : 0);
