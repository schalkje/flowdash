import { expect, test } from '@playwright/test';
import { settled } from './helpers/canvas.js';
import { baselineData, loadDashboard } from './helpers/api-hooks.js';

/** Without spacing, margin and minimap in the data, these come from the defaults. */
function data() {
  const input = baselineData();
  delete input.settings.minimap;
  return input;
}

const readState = (page) =>
  page.evaluate(() => {
    const { root } = window.dashboard.main;
    const { nodeSpacing, containerMargin, minimap } = window.dashboard.data.settings;
    return {
      boxes: root
        .getAllNodes(false)
        .map(({ id, x, y, data: d }) => [id, ...[x, y, d.width, d.height].map(Math.round)]),
      settings: JSON.parse(JSON.stringify({ nodeSpacing, containerMargin, minimap })),
    };
  });

test('settings changed on a live dashboard do not reach the next one', async ({ page }) => {
  await loadDashboard(page, data());
  await settled(page);
  const first = await readState(page);

  await page.evaluate(() => {
    const { settings } = window.dashboard.data;
    settings.nodeSpacing.vertical = 70;
    settings.containerMargin.left = 60;
    Object.assign(settings.minimap, { mode: 'hidden', collapsed: true, size: 's' });
    window.dashboard.destroy();
  });
  await page.evaluate((d) => window.buildDashboard(d), data());
  await settled(page);
  expect(await readState(page)).toEqual(first);
});

test('the settings panel of the demos does not change the defaults', async ({ page }) => {
  await page.goto('/01_basicNodes/01_basic/basic.html');
  const spacing = page.locator('#numNodeSpacingV');
  await spacing.waitFor({ state: 'attached' });
  const readDefaults = () =>
    page.evaluate(async () => {
      const { DEFAULT_SETTINGS } = await import('/dashboard/js/configManager.js');
      return JSON.stringify(DEFAULT_SETTINGS);
    });
  const before = await readDefaults();
  await spacing.evaluate((/** @type {HTMLInputElement} */ input) => {
    input.value = '77';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(await readDefaults()).toBe(before);
});

test('a minimap size in pixels is used', async ({ page }) => {
  const input = data();
  input.settings.minimap = { size: { width: 200, height: 100 } };
  await loadDashboard(page, input);
  await expect.poll(() => page.evaluate(() => window.dashboard.minimap.targetWidthPx)).toBe(200);
});
