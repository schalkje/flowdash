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

test.describe('setData() keeps the drawn minimap as it is', () => {
  const state = (page) =>
    page.evaluate(() => {
      const { mode, pinned, collapsed, size } = window.dashboard.data.settings.minimap;
      return { mode, pinned, collapsed, size };
    });
  const minimap = (page) => page.locator('#graph-host .minimap-svg');

  async function refresh(page, input) {
    await page.evaluate((d) => window.dashboard.setData(d), input);
    await settled(page);
    // The refresh of the minimap follows 50 ms later, in an idle moment.
    await page.waitForFunction(() => window.dashboard._minimapInitialized);
  }

  for (const [name, settings] of [
    ['without minimap settings', undefined],
    ['with a minimap mode', { mode: 'always' }],
  ]) {
    test(`with data ${name}`, async ({ page }) => {
      const input = data();
      if (settings) input.settings.minimap = settings;
      await loadDashboard(page, input);
      await expect(minimap(page)).toBeVisible();
      const before = await state(page);
      expect(before).toEqual({ mode: 'always', pinned: true, collapsed: false, size: 'm' });

      await refresh(page, input);
      expect(await state(page)).toEqual(before);
      await expect(minimap(page)).toBeVisible();

      // The buttons work on the settings in use now.
      const click = (part) =>
        page.evaluate((key) => {
          window.dashboard.minimap[key].node().dispatchEvent(new MouseEvent('click'));
        }, part);
      await click('pinButton');
      expect(await state(page)).toMatchObject({ mode: 'hover', pinned: false });
      await click('pinButton');
      await click('sizeButton');
      expect(await state(page)).toMatchObject({ mode: 'always', pinned: true, size: 'l' });
      await refresh(page, input);
      expect(await state(page)).toMatchObject({ mode: 'always', pinned: true, size: 'l' });
    });
  }

  test('except for what the new data sets', async ({ page }) => {
    await loadDashboard(page, data());
    await expect(minimap(page)).toBeVisible();
    const input = data();
    input.settings.minimap = { mode: 'hover', collapsed: true, size: 's' };
    await refresh(page, input);
    expect(await state(page)).toEqual({ mode: 'hover', pinned: false, collapsed: true, size: 's' });
    await expect(minimap(page)).toBeHidden();
    expect(await page.evaluate(() => window.dashboard.minimap.targetWidthPx)).toBe(180);
    await expect(page.locator('#graph-host .zoom-cockpit')).toHaveCount(1);
  });

  const clickPart = (page, part) =>
    page.evaluate((key) => {
      window.dashboard.minimap[key].node().dispatchEvent(new MouseEvent('click'));
    }, part);

  test('and draws it open and pinned again when the data asks for that', async ({ page }) => {
    const input = data();
    input.settings.minimap = { mode: 'always' };
    await loadDashboard(page, input);
    await expect(minimap(page)).toBeVisible();
    await clickPart(page, 'pinButton');
    await page.evaluate(() => window.dashboard.minimap.setCollapsed(true));
    await expect(minimap(page)).toBeHidden();

    await refresh(page, input);
    await expect(minimap(page)).toBeVisible();
    expect(await state(page)).toMatchObject({ mode: 'always', pinned: true, collapsed: false });
    const pressed = await page.evaluate(() =>
      window.dashboard.minimap.pinButton.attr('aria-pressed'),
    );
    expect(pressed).toBe('true');
  });

  test('and a data object shown before brings back its own', async ({ page }) => {
    await loadDashboard(page, data());
    await expect(minimap(page)).toBeVisible();
    const sizes = () =>
      page.evaluate(() => [
        window.dashboard.data.settings.minimap.size,
        window.dashboard.minimap.targetWidthPx,
      ]);
    const show = async (name) => {
      await page.evaluate((key) => window.dashboard.setData(window[key]), name);
      await settled(page);
      await page.waitForFunction(() => window.dashboard._minimapInitialized);
    };
    await page.evaluate((other) => {
      window.one = window.dashboard.data;
      window.two = other;
    }, data());
    await clickPart(page, 'sizeButton');
    await show('two');
    expect(await sizes()).toEqual(['l', 400]);
    await clickPart(page, 'sizeButton');
    expect(await sizes()).toEqual(['s', 180]);
    await show('one');
    expect(await sizes()).toEqual(['l', 400]);
  });

  for (const off of [null, undefined, false, { enabled: false }, { mode: 'hidden' }]) {
    test(`and removes it for minimap: ${JSON.stringify(off)}`, async ({ page }) => {
      await loadDashboard(page, data());
      await expect(minimap(page)).toBeVisible();
      const input = data();
      input.settings.minimap = off;
      await refresh(page, input);
      await expect(page.locator('#graph-host .zoom-cockpit')).toHaveCount(0);
      await expect(page.locator('#graph g[id="leaf-a1"]')).toHaveCount(1);
      await expect(page.locator('.flowdash-loading-container:visible')).toHaveCount(0);

      await refresh(page, data());
      await expect(minimap(page)).toBeVisible();
    });
  }
});
