#!/usr/bin/env node
/**
 * Rebuild the screenshots used in the README.
 * Requires the dev dependency @playwright/test and `npx playwright install chromium`.
 */
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';
import { startServer } from './serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'docs', 'screenshots');
await mkdir(outDir, { recursive: true });

const { server, url } = await startServer({ port: 0 });
const browser = await chromium.launch();
const shot = (page, name) => page.screenshot({
  path: join(outDir, name),
  animations: 'disabled',
});
const waitReady = (page) => page.waitForFunction(
  () => document.querySelector('#status-pill')?.dataset.state === 'ready',
  null,
  { timeout: 180000 }
);
const scrollToLab = (page) => page.evaluate(() => {
  document.documentElement.style.scrollBehavior = 'auto';
  const lab = document.querySelector('#lab');
  window.scrollTo(0, lab.offsetTop - 66);
});

try {
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await desktop.newPage();
  await page.goto(`${url}?lang=en`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(900);
  await shot(page, 'hero.png');

  await page.locator('#train-btn').click();
  await waitReady(page);
  await scrollToLab(page);
  await page.waitForTimeout(250);
  await shot(page, 'lab-ready.png');

  await page.locator('#plan-btn').click();
  await page.waitForFunction(
    () => ['success', 'failed'].includes(document.querySelector('#status-pill')?.dataset.state),
    null,
    { timeout: 60000 }
  );
  await page.waitForTimeout(200);
  await shot(page, 'lab.png');

  await page.locator('#lang-toggle').click();
  await scrollToLab(page);
  await page.waitForTimeout(250);
  await shot(page, 'lab-zh.png');
  await desktop.close();

  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  });
  const small = await mobile.newPage();
  await small.goto(`${url}?lang=en`, { waitUntil: 'networkidle' });
  await small.evaluate(() => document.fonts.ready);
  await small.locator('#train-btn').click();
  await waitReady(small);
  await small.evaluate(() => {
    document.documentElement.style.scrollBehavior = 'auto';
    const lab = document.querySelector('#lab');
    window.scrollTo(0, lab.offsetTop - 56);
  });
  await small.waitForTimeout(500);
  await shot(small, 'mobile.png');
  await mobile.close();
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

console.log(`Screenshots written to ${outDir}`);
