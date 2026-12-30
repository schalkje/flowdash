import { test, expect } from '@playwright/test';
import { canvas } from './helpers/canvas.js';
import { gotoAndReady } from './helpers/ready.js';

test('canvas() finds each node once while the minimap shows its copies', async ({ page }) => {
  await gotoAndReady(page, '/dashboard/flowdash-js.html');
  const minimapNodes = page.locator('.minimap-svg g.adapter');
  await expect(page.locator('.minimap-svg')).toBeVisible();
  await expect(minimapNodes.first()).toBeAttached();

  const ids = await canvas(page)
    .locator('g.adapter')
    .evaluateAll((nodes) => nodes.map((n) => n.id));
  expect(ids.length).toBeGreaterThan(0);
  expect(new Set(ids).size).toBe(ids.length);

  // A page-wide locator does match the copies: this is what canvas() is for.
  expect(await page.locator('g.adapter').count()).toBeGreaterThan(ids.length);
});
