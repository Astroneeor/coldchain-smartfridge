// Click-through smoke test in a real browser. Usage: node e2e/smoke.mjs [baseUrl] [screenshotDir]
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const base = process.argv[2] ?? 'http://localhost:5173';
const out = process.argv[3] ?? '.';
const errors = [];

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
for (const [name, viewport, scheme] of [
  ['desktop', { width: 1280, height: 900 }, 'light'],
  ['phone', { width: 390, height: 844 }, 'dark'],
]) {
  const ctx = await browser.newContext({ viewport, colorScheme: scheme, deviceScaleFactor: 2, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name} console: ${m.text()}`));
  const shot = (s) => page.screenshot({ path: join(out, `${name}-${s}.png`), fullPage: true });

  await page.goto(base);
  await page.getByText('No trips yet').waitFor();
  await shot('1-empty');

  // Bad file is rejected with a line number
  await page.goto(`${base}/#/import`);
  await page.setInputFiles('input[type=file]', { name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('seq,utc\n1,2') });
  await page.locator('.error').waitFor();
  console.log(name, 'bad file →', await page.locator('.error').innerText());

  // Simulated 80 h box → trip editor
  await page.locator('summary', { hasText: 'Simulated box' }).click();
  await page.getByRole('button', { name: '80-hour log' }).click();
  await page.getByRole('heading', { name: 'Set the trip' }).waitFor();
  await page.getByPlaceholder('e.g. Insulin').fill('Insulin delivery');
  await shot('2-editor');
  await page.getByRole('button', { name: 'Save trip' }).click();

  await page.locator('.headline').waitFor();
  console.log(name, 'headline →', await page.locator('.headline').innerText());
  console.log(name, 'excursion rows →', await page.locator('table.exc tbody tr').count());
  await shot('3-detail');

  // Hover tooltip + zoom on an excursion row
  const box = await page.locator('.chart .u-over').boundingBox();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2);
  console.log(name, 'tooltip visible →', await page.locator('.tip').isVisible());
  await page.locator('table.exc tbody tr').first().click();
  await shot('4-zoomed');

  // Re-import the exported CSV: should report no new data
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
  const csvPath = join(out, `${name}-export.csv`);
  await dl.saveAs(csvPath);
  await page.goto(`${base}/#/import`);
  await page.setInputFiles('input[type=file]', csvPath);
  await page.locator('.notice').waitFor();
  console.log(name, 're-import →', await page.locator('.notice p').innerText());

  // Persists across reload
  await page.goto(base);
  await page.reload();
  await page.locator('.trip-row').first().waitFor();
  console.log(name, 'trips after reload →', await page.locator('.trip-row').count());
  await shot('5-list');
  await ctx.close();
}
await browser.close();
writeFileSync(join(out, 'errors.txt'), errors.join('\n'));
console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'no page errors');
