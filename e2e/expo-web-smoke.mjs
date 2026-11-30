// Click-through of the Expo app's web build at phone size.
// Usage: node e2e/expo-web-smoke.mjs [baseUrl] [screenshotDir]   (CHROME=/path/to/chrome to override)
import { chromium } from 'playwright';
import { join } from 'node:path';

const base = process.argv[2] ?? 'http://localhost:8081';
const out = process.argv[3] ?? '.';
const errors = [];
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});

for (const scheme of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme, deviceScaleFactor: 2, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${scheme}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${scheme} console: ${m.text()}`));
  const shot = (s) => page.screenshot({ path: join(out, `expo-${scheme}-${s}.png`), fullPage: true });

  await page.goto(base);
  await page.getByText('No trips yet').waitFor({ timeout: 60000 });
  await shot('1-empty');
  await page.getByText('Get data from box').first().click();
  await page.getByText('80 hours').click();
  await page.getByText('Set start here').waitFor({ timeout: 30000 });

  // Scrub the graph, then set the end there
  const chart = page.locator('svg', { has: page.locator('text', { hasText: '8°' }) }).first();
  const b = await chart.boundingBox();
  await page.mouse.move(b.x + b.width * 0.6, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.62, b.y + b.height / 2);
  await page.mouse.up();
  await page.getByPlaceholder('Name, e.g. Insulin delivery').fill('Insulin delivery');
  await shot('2-editor');
  await page.getByText('Save trip').click();

  await page.getByText('Excursions').waitFor({ timeout: 30000 });
  console.log(scheme, 'banner →', await page.getByText(/The box was outside|All readings stayed/).innerText());
  await shot('3-detail');

  await page.goto(base);
  await page.getByText('Insulin delivery').waitFor({ timeout: 30000 });
  console.log(scheme, 'trip persisted after reload → yes');
  await shot('4-list');
  await ctx.close();
}
await browser.close();
console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'no page errors');
