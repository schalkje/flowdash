import { test, expect } from '@playwright/test';
import { canvas, nodeById, settled, zoomButton } from './helpers/canvas.js';
import { gotoAndReady } from './helpers/ready.js';

// dwh/adapter dataset of the main page: columns 1 > columns 2 > lane 3 > adapter 4.
const PARENT = '2';
const CHILD = '3';

const scale = (page) =>
  canvas(page)
    .locator('g.dashboard')
    .evaluate((g) => Number(/scale\(([^)]+)\)/.exec(g.getAttribute('transform'))[1]));

test.describe('Double-click zooms to the node', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAndReady(page, '/dashboard/flowdash-js.html');
    // The first zoom, to the whole dashboard, can come after the ready signal.
    await expect(canvas(page).locator('g.dashboard')).toHaveAttribute('transform', /scale\(/);
    await settled(page);
  });

  for (const [label, id, selector, position] of [
    ['the header of a container', PARENT, ':scope > g.zone-header > rect.header-background'],
    ['the margin of a container', PARENT, ':scope > g.zone-container > rect.container-shape', 1],
    ['the header of a nested container', CHILD, ':scope > g.zone-header > rect.header-background'],
    ['a node inside a container', 'staging_4', ':scope > rect.shape'],
  ]) {
    test(`on ${label}`, async ({ page }) => {
      const before = await scale(page);
      const target = nodeById(page, id).locator(selector);
      const box = await target.boundingBox();
      const x = box.x + (position ? 3 : box.width / 2);
      await page.mouse.dblclick(x, box.y + box.height / 2);
      await expect.poll(() => scale(page)).toBeGreaterThan(before * 1.05);
    });
  }

  test('a double-click on the background zooms back out to the whole dashboard', async ({
    page,
  }) => {
    const before = await scale(page);
    await nodeById(page, CHILD)
      .locator(':scope > g.zone-header > rect.header-background')
      .dblclick();
    await expect.poll(() => scale(page)).toBeGreaterThan(before * 1.05);
    await settled(page);
    await canvas(page).evaluate((svg) =>
      svg.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })),
    );
    await expect.poll(() => scale(page)).toBeCloseTo(before, 1);
  });

  test('every container has one zoom button', async ({ page }) => {
    const containers = canvas(page).locator('g:has(> g.zone-container)');
    expect(await containers.count()).toBeGreaterThan(0);
    for (const container of await containers.all()) {
      await expect(zoomButton(container)).toHaveCount(1);
    }
  });
});
