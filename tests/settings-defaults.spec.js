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

test.describe('setData() keeps the state of the minimap', () => {
  const state = (page) =>
    page.evaluate(() => {
      const { mode, pinned, collapsed, size } = window.dashboard.data.settings.minimap;
      return { mode, pinned, collapsed, size };
    });
  const minimap = (page) => page.locator('#graph-host .minimap-svg');
  const click = (page, part) =>
    page.evaluate((key) => {
      window.dashboard.minimap[key].node().dispatchEvent(new MouseEvent('click'));
    }, part);

  async function refreshed(page) {
    await settled(page);
    // The refresh of the minimap follows 50 ms later, in an idle moment.
    await page.waitForFunction(() => window.dashboard._minimapInitialized);
  }

  async function refresh(page, input) {
    await page.evaluate((d) => window.dashboard.setData(d), input);
    await refreshed(page);
  }

  test('with data without minimap settings', async ({ page }) => {
    await loadDashboard(page, data());
    await expect(minimap(page)).toBeVisible();
    const before = await state(page);
    expect(before).toEqual({ mode: 'always', pinned: true, collapsed: false, size: 'm' });

    await refresh(page, data());
    expect(await state(page)).toEqual(before);
    await expect(minimap(page)).toBeVisible();

    // The buttons work on the settings in use now.
    await click(page, 'pinButton');
    expect(await state(page)).toMatchObject({ mode: 'hover', pinned: false });
    await refresh(page, data());
    expect(await state(page)).toMatchObject({ mode: 'hover', pinned: false });
    await click(page, 'pinButton');
    await click(page, 'sizeButton');
    await refresh(page, data());
    expect(await state(page)).toMatchObject({ mode: 'always', pinned: true, size: 'l' });
  });

  test('with data that sets only another minimap setting', async ({ page }) => {
    await loadDashboard(page, data());
    await expect(minimap(page)).toBeVisible();
    const input = data();
    input.settings.minimap = { size: 's' };
    await refresh(page, input);
    expect(await state(page)).toEqual({
      mode: 'always',
      pinned: true,
      collapsed: false,
      size: 's',
    });
    await expect(minimap(page)).toBeVisible();
  });

  test('with a data object that was shown before', async ({ page }) => {
    await loadDashboard(page, data());
    await expect(minimap(page)).toBeVisible();
    await page.evaluate((other) => {
      window.one = window.dashboard.data;
      window.two = other;
    }, data());
    const show = async (name) => {
      await page.evaluate((key) => window.dashboard.setData(window[key]), name);
      await refreshed(page);
    };
    const sizes = () =>
      page.evaluate(() => [
        window.dashboard.data.settings.minimap.size,
        window.dashboard.minimap.targetWidthPx,
      ]);
    await click(page, 'sizeButton');
    await show('two');
    expect(await sizes()).toEqual(['l', 400]);
    await click(page, 'sizeButton');
    await show('one');
    expect(await sizes()).toEqual(['s', 180]);
  });

  for (const none of [null, undefined]) {
    test(`and shows data with minimap: ${none}`, async ({ page }) => {
      await loadDashboard(page, data());
      await expect(minimap(page)).toBeVisible();
      const input = data();
      input.settings.minimap = none;
      await refresh(page, input);
      await expect(page.locator('#graph g[id="leaf-a1"]')).toHaveCount(1);
      await expect(page.locator('.flowdash-loading-container:visible')).toHaveCount(0);
    });
  }
});
