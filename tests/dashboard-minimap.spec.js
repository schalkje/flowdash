import { expect, test } from '@playwright/test';
import { baselineData, loadDashboard } from './helpers/api-hooks.js';

function data(label = 'One') {
  const input = baselineData({ minimap: { enabled: true, mode: 'always' } });
  input.nodes[0].label = label;
  return input;
}

test('each dashboard keeps its own minimap through initialization and setData', async ({
  page,
}) => {
  await page.clock.install();
  await loadDashboard(page, data());
  const first = page.locator('#graph-host .zoom-cockpit');
  const second = page.locator('#second-host .zoom-cockpit');
  await expect(first).toHaveCount(1);

  await page.evaluate(async (input) => {
    const host = document.createElement('div');
    host.id = 'second-host';
    host.innerHTML = '<svg id="second-graph" class="canvas" width="800" height="600"></svg>';
    document.body.appendChild(host);
    const other = new window.flowDashboard.Dashboard(input);
    await other.initialize('#second-graph');
  }, data('Two'));
  await expect(second).toHaveCount(1);

  // Cross the old five-second cleanup interval without sleeping in the test.
  await page.clock.fastForward(6000);
  await expect(first).toHaveCount(1);
  await expect(second).toHaveCount(1);
  await expect(first.locator('.minimap')).toContainText('One');
  await expect(second.locator('.minimap')).toContainText('Two');
  const original = await second.elementHandle();
  await page.evaluate((input) => window.dashboard.setData(input), data('New'));
  // Run both the next animation frame and the deferred minimap initialization.
  await page.clock.runFor(100);
  await expect(first.locator('.minimap')).toContainText('New');
  await expect(second.locator('.minimap')).toContainText('Two');
  expect(await original.evaluate((node) => node.isConnected)).toBe(true);
  await expect(second).toHaveCount(1);
});

test('repeated setData removes stale minimaps and keeps the live one', async ({ page }) => {
  await page.clock.install();
  await loadDashboard(page, data());
  const cockpit = page.locator('#graph-host .zoom-cockpit');
  await expect(cockpit).toHaveCount(1);
  const original = await cockpit.elementHandle();
  await cockpit.evaluate((node) => node.before(node.cloneNode(false)));

  for (let i = 0; i < 3; i++) {
    await page.evaluate((input) => window.dashboard.setData(input), data());
    await page.clock.runFor(100);
    await expect(cockpit).toHaveCount(1);
  }
  expect(await original.evaluate((node) => node.isConnected)).toBe(true);
});
