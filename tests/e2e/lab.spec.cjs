const { test, expect } = require('@playwright/test');

test.describe('LatentTinker lab', () => {
  test('loads locally with no page errors or remote requests', async ({ page }) => {
    const errors = [];
    const remote = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('request', (request) => {
      const url = request.url();
      if (!url.startsWith('http://127.0.0.1:4173/') && !url.startsWith('data:')) remote.push(url);
    });

    await page.goto('/?lang=en');
    await expect(page).toHaveTitle(/LatentTinker/);
    await expect(page.locator('#status-pill')).toHaveText('untrained');
    await expect(page.locator('#plan-btn')).toBeDisabled();
    await expect(page.locator('#m-steps')).toHaveText('0');
    await expect(page.locator('#arena')).toBeVisible();
    await expect(page.locator('#latent')).toBeVisible();

    const sizes = await page.evaluate(() => {
      const box = (id) => {
        const r = document.getElementById(id).getBoundingClientRect();
        return [r.width, r.height];
      };
      return { arena: box('arena'), latent: box('latent'), fonts: document.fonts.status };
    });
    expect(sizes.arena[0]).toBeGreaterThan(200);
    expect(sizes.arena[1]).toBeGreaterThan(150);
    expect(sizes.latent[0]).toBeGreaterThan(200);
    expect(errors).toEqual([]);
    expect(remote).toEqual([]);
  });

  test('trains from pixels and plans to a goal', async ({ page }) => {
    test.setTimeout(240000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/?lang=en');

    await page.locator('#train-btn').click();
    await expect(page.locator('#status-pill')).toHaveAttribute('data-state', 'ready', { timeout: 180000 });
    await expect(page.locator('#m-steps')).toHaveText('2,000');
    await expect(page.locator('#plan-btn')).toBeEnabled();
    await expect(page.locator('#train-btn')).toContainText('more');

    const r2 = Number.parseFloat(await page.locator('#m-r2').textContent());
    const rank = Number.parseFloat(await page.locator('#m-rank').textContent());
    const loss = Number.parseFloat(await page.locator('#m-loss').textContent());
    expect(r2).toBeGreaterThan(0.85);
    expect(rank).toBeGreaterThan(1.5);
    expect(loss).toBeLessThan(0.1);

    await page.locator('#plan-btn').click();
    await expect(page.locator('#status-pill')).toHaveAttribute('data-state', 'success', { timeout: 60000 });
    await expect(page.locator('#m-plan')).toContainText('reached');
    await expect(page.locator('#loss-empty')).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('switches between English and Simplified Chinese', async ({ page }) => {
    await page.goto('/?lang=en');
    await page.locator('#lang-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(page.locator('#lang-toggle')).toHaveText('EN');
    await expect(page.locator('#train-btn')).toContainText('训练');
    await expect(page.locator('#status-pill')).toHaveText('未训练');
    await page.locator('#lang-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('#status-pill')).toHaveText('untrained');
  });

  test('mobile layout fits and controls stay reachable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?lang=en');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.locator('#arena')).toBeVisible();
    await expect(page.locator('#train-btn')).toBeVisible();
    await expect(page.locator('#plan-btn')).toBeDisabled();
    const buttons = await page.locator('.run-row button').count();
    expect(buttons).toBe(5);
  });
});
