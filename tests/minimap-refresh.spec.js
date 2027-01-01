import { expect, test } from '@playwright/test';
import { settled } from './helpers/canvas.js';
import { baselineData, loadDashboard } from './helpers/api-hooks.js';

const NONE = Symbol('no minimap settings');

function data(minimap = NONE) {
  const input = baselineData();
  delete input.settings.minimap;
  if (minimap !== NONE) input.settings.minimap = minimap;
  return input;
}

const minimap = (page) => page.locator('#graph-host .minimap-svg');
const cockpit = (page) => page.locator('#graph-host .zoom-cockpit');

/** The settings in use, and what is drawn. */
const state = (page) =>
  page.evaluate(() => {
    const { minimap: drawn, data: shown } = window.dashboard;
    const { mode, pinned, collapsed, size } = shown.settings.minimap;
    return {
      mode,
      pinned,
      collapsed,
      size,
      drawn: {
        pinned: drawn.pinButton.attr('aria-pressed') === 'true',
        collapsed: drawn.svg.style('display') === 'none',
        width: drawn.targetWidthPx,
        label: drawn.sizeLabel.text(),
      },
    };
  });
const WIDTHS = { s: 180, m: 244, l: 400 };
const expected = (mode, pinned, collapsed, size) => ({
  mode,
  pinned,
  collapsed,
  size,
  drawn: { pinned, collapsed, width: WIDTHS[size], label: size.toUpperCase() },
});

const click = (page, part) =>
  page.evaluate((key) => {
    window.dashboard.minimap[key].node().dispatchEvent(new MouseEvent('click'));
  }, part);

async function refreshed(page) {
  await settled(page);
  // The refresh of the minimap follows 50 ms later, in an idle moment.
  await page.waitForFunction(() => window.dashboard._minimapInitialized);
}

async function refresh(page, ...inputs) {
  // Without waiting in between
  await page.evaluate((all) => Promise.all(all.map((d) => window.dashboard.setData(d))), inputs);
  await refreshed(page);
}

async function load(page, input) {
  await loadDashboard(page, input);
  await refreshed(page);
}

const mark = (page) =>
  page.evaluate(() => {
    window.cockpit = window.dashboard.minimap.cockpit.node();
  });
const isMarked = (page) =>
  page.evaluate(
    () => window.cockpit.isConnected && window.cockpit === window.dashboard.minimap.cockpit.node(),
  );

test.describe('Equal data leaves the minimap as the user has it', () => {
  for (const [name, settings] of [
    ['without minimap settings', NONE],
    ['with a mode', { mode: 'always' }],
    ['with a mode, pin and collapsed state', { mode: 'always', pinned: false, collapsed: true }],
  ]) {
    test(name, async ({ page }) => {
      await load(page, data(settings));
      await mark(page);
      expect(await state(page)).toEqual(expected('always', true, false, 'm'));
      await refresh(page, data(settings));
      expect(await state(page)).toEqual(expected('always', true, false, 'm'));
      await expect(minimap(page)).toBeVisible();

      await click(page, 'sizeButton');
      await click(page, 'collapseButton');
      await refresh(page, data(settings));
      expect(await state(page)).toEqual(expected('always', true, true, 'l'));

      await click(page, 'collapsedIcon');
      await refresh(page, data(settings));
      expect(await state(page)).toEqual(expected('always', true, false, 'l'));

      await click(page, 'pinButton');
      await refresh(page, data(settings));
      expect(await state(page)).toMatchObject({ mode: 'hover', pinned: false, size: 'l' });
      expect((await state(page)).drawn.pinned).toBe(false);
      await click(page, 'pinButton');
      await refresh(page, data(settings));
      expect(await state(page)).toMatchObject({ mode: 'always', pinned: true, size: 'l' });
      expect(await isMarked(page)).toBe(true);
    });
  }

  test('on a second dashboard from the same data object', async ({ page }) => {
    await load(page, data());
    await page.evaluate(async () => {
      const used = window.dashboard.data;
      window.dashboard.destroy();
      window.dashboard = new window.flowDashboard.Dashboard(used);
      await window.dashboard.initialize('#graph');
    });
    await refreshed(page);
    await click(page, 'sizeButton');
    await refresh(page, data());
    expect(await state(page)).toEqual(expected('always', true, false, 'l'));
  });

  test('after the page replaced the settings of the dashboard', async ({ page }) => {
    await load(page, data());
    await click(page, 'sizeButton');
    await page.evaluate(() => {
      const shown = window.dashboard.data;
      shown.settings = { ...shown.settings, showBoundingBox: false };
    });
    await refresh(page, data());
    expect(await state(page)).toEqual(expected('always', true, false, 'l'));
  });

  test('after the page replaced the settings by only some', async ({ page }) => {
    await load(page, data());
    for (const some of [{}, { minimap: { size: 's' } }]) {
      const size = some.minimap?.size || 'm';
      await page.evaluate((settings) => {
        window.dashboard.data.settings = settings;
      }, some);
      await refresh(page, data());
      expect(await state(page)).toEqual(expected('always', true, false, size));
      expect(
        await page.evaluate(() => window.dashboard.data.settings.minimap.autoInitMaxNodes),
      ).toBe(500);
    }
  });

  test('with an empty mode, also when the window became smaller', async ({ page }) => {
    await load(page, data({ mode: null }));
    await expect(cockpit(page)).toHaveCount(1);
    await page.setViewportSize({ width: 500, height: 700 });
    await refresh(page, data({ mode: null }));
    await expect(cockpit(page)).toHaveCount(1);
  });

  test('on a large dashboard, where the minimap was opened on request', async ({ page }) => {
    const settings = { autoInitMaxNodes: 1 };
    await loadDashboard(page, data(settings));
    await settled(page);
    await expect(cockpit(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.dashboard.initMinimap())).toBe(true);
    await mark(page);

    const other = data({ ...settings, size: 's' });
    other.nodes[0].label = 'Renamed';
    await refresh(page, other);
    expect(await isMarked(page)).toBe(true);
    expect(await state(page)).toEqual(expected('always', true, false, 's'));
    await expect(minimap(page)).toContainText('Renamed');
  });
});

test.describe('Other data changes the minimap where it differs', () => {
  test('a size, also in pixels', async ({ page }) => {
    await load(page, data());
    await mark(page);
    await click(page, 'collapseButton');
    await refresh(page, data({ size: 's' }));
    expect(await state(page)).toEqual(expected('always', true, true, 's'));
    await refresh(page, data({ size: { width: 200 } }));
    expect((await state(page)).drawn).toMatchObject({ width: 200, collapsed: true });
    await refresh(page, data());
    expect(await state(page)).toEqual(expected('always', true, true, 'm'));
    expect(await isMarked(page)).toBe(true);
  });

  test('a mode, which starts as on a new dashboard', async ({ page }) => {
    await load(page, data({ mode: 'always' }));
    await mark(page);
    await click(page, 'sizeButton');
    await refresh(page, data({ mode: 'hover', collapsed: true }));
    expect(await state(page)).toEqual(expected('hover', false, true, 'l'));
    await page.locator('#graph-host .minimap-collapsed-icon').dispatchEvent('mouseenter');
    await expect(minimap(page)).toBeVisible();

    await refresh(page, data({ mode: 'always' }));
    expect(await state(page)).toEqual(expected('always', true, false, 'l'));
    expect(await isMarked(page)).toBe(true);
  });

  test('a mode that the user had chosen already', async ({ page }) => {
    await load(page, data({ mode: 'hover' }));
    await click(page, 'pinButton');
    await refresh(page, data({ mode: 'always' }));
    expect(await state(page)).toEqual(expected('always', true, false, 'm'));
  });

  test('but not a pin that the mode sets anyway', async ({ page }) => {
    await load(page, data({ mode: 'always', pinned: true }));
    await refresh(page, data({ mode: 'always' }));
    expect(await state(page)).toEqual(expected('always', true, false, 'm'));
    const copy = await page.evaluate(() => JSON.parse(JSON.stringify(window.dashboard.data)));
    for (const input of [copy, data()]) {
      await refresh(page, input);
      expect(await state(page)).toEqual(expected('always', true, false, 'm'));
    }
  });

  test('the mode of the settings in use, changed by the page', async ({ page }) => {
    await load(page, data());
    const change = async (settings) => {
      await page.evaluate((changes) => {
        Object.assign(window.dashboard.data.settings.minimap, changes);
        return window.dashboard.setData(window.dashboard.data);
      }, settings);
      await refreshed(page);
    };
    await change({ mode: 'hover', pinned: true });
    expect(await state(page)).toEqual(expected('hover', true, false, 'm'));
    await change({ mode: 'hover', pinned: false });
    expect(await state(page)).toMatchObject({ mode: 'hover', pinned: false });
    for (const off of ['disabled', 'hidden']) {
      await change({ mode: 'always' });
      expect(await state(page)).toEqual(expected('always', true, false, 'm'));
      await change({ mode: off });
      await expect(cockpit(page)).toHaveCount(0);
    }
    await refresh(page, data({ mode: 'hidden' }));
    await change({ mode: 'always' });
    expect(await state(page)).toEqual(expected('always', true, false, 'm'));
  });

  test('a mode after data that came while loading', async ({ page }) => {
    await load(page, data());
    await page.evaluate(
      async ([first, second]) => {
        window.dashboard.destroy();
        window.dashboard = new window.flowDashboard.Dashboard(first);
        const ready = window.dashboard.initialize('#graph');
        window.dashboard.data = second;
        await ready;
      },
      [data({ mode: 'always' }), data({ mode: 'hover' })],
    );
    await refreshed(page);
    expect(await state(page)).toMatchObject({ mode: 'hover', pinned: false });
    await refresh(page, data({ mode: 'always' }));
    expect(await state(page)).toEqual(expected('always', true, false, 'm'));
  });

  test('a mode that the page changed between two dashboards', async ({ page }) => {
    await load(page, data());
    await page.evaluate(async () => {
      const used = window.dashboard.data;
      window.dashboard.destroy();
      used.settings.minimap.mode = 'hover';
      window.dashboard = new window.flowDashboard.Dashboard(used);
      await window.dashboard.initialize('#graph');
    });
    await refreshed(page);
    expect(await state(page)).toMatchObject({ mode: 'hover' });
    await refresh(page, data({ mode: 'always' }));
    expect(await state(page)).toEqual(expected('always', true, false, 'm'));
  });

  test('a mode, also while the pointer was on the minimap before', async ({ page }) => {
    await load(page, data());
    await page.evaluate(() => {
      window.dashboard.minimap.state.isHover = true;
    });
    await refresh(page, data({ mode: 'hover', collapsed: true }));
    expect(await state(page)).toEqual(expected('hover', false, true, 'm'));
  });

  test('one part of a setting, and not the other parts', async ({ page }) => {
    await load(page, data());
    await page.evaluate(() => {
      const path = 'data.settings.minimap.scaleIndicator.visible';
      window.flowDashboard.setDashboardProperty(window.dashboard, path, false);
    });
    await refresh(page, data({ scaleIndicator: { decimals: 1 } }));
    const scale = await page.evaluate(() => window.dashboard.data.settings.minimap.scaleIndicator);
    expect(scale).toEqual({ visible: false, type: 'percent', decimals: 1 });
    await expect(page.locator('#graph-host .minimap-scale')).toHaveCount(0);
  });

  test('an empty size, which gives the normal one', async ({ page }) => {
    await load(page, data({ size: 's' }));
    await refresh(page, data({ size: null }));
    expect((await state(page)).drawn).toMatchObject({ width: 244, label: 'M' });
  });

  test('the scale', async ({ page }) => {
    const scale = page.locator('#graph-host .minimap-scale');
    await load(page, data());
    await expect(scale).toHaveText(/%/);
    await refresh(page, data({ scaleIndicator: { visible: false } }));
    await expect(scale).toHaveCount(0);
    await refresh(page, data());
    await expect(scale).toHaveText(/%/);
  });

  test('a data object that the page changed', async ({ page }) => {
    await load(page, data());
    const show = (change) =>
      page.evaluate(
        ([source, settings]) => {
          window.kept ??= window.dashboard.data;
          const next = source === 'kept' ? window.kept : source;
          if (settings) Object.assign(next.settings.minimap, settings);
          return window.dashboard.setData(next);
        },
        [change.data ?? 'kept', change.settings],
      );
    // The one that is shown now
    await show({ settings: { size: 's' } });
    await refreshed(page);
    expect(await state(page)).toEqual(expected('always', true, false, 's'));
    // One that was shown before
    await show({ data: data() });
    await refreshed(page);
    await show({ settings: { size: 'l' } });
    await refreshed(page);
    expect(await state(page)).toEqual(expected('always', true, false, 'l'));
  });

  for (const off of [{ enabled: false }, { mode: 'hidden' }, { mode: 'disabled' }, null, false]) {
    test(`off: ${JSON.stringify(off)}`, async ({ page }) => {
      await load(page, data());
      for (let i = 0; i < 2; i += 1) {
        await refresh(page, data(off));
        await expect(cockpit(page)).toHaveCount(0);
        expect(await page.evaluate(() => window.dashboard.initMinimap())).toBe(false);
        await expect(page.locator('#graph g[id="leaf-a1"]')).toHaveCount(1);
        await expect(page.locator('.flowdash-loading-container:visible')).toHaveCount(0);
      }
      await refresh(page, data());
      expect(await state(page)).toEqual(expected('always', true, false, 'm'));
      await expect(minimap(page)).toBeVisible();
    });
  }

  test('off on a small screen, for an empty mode', async ({ page }) => {
    await page.setViewportSize({ width: 500, height: 700 });
    await load(page, data());
    await expect(cockpit(page)).toHaveCount(1);
    await refresh(page, data({ mode: null }));
    await expect(cockpit(page)).toHaveCount(0);
  });

  test('after the page turned it on for data without one', async ({ page }) => {
    await load(page, data(null));
    await page.evaluate(() => {
      window.dashboard.data.settings.minimap = { mode: 'always' };
    });
    for (let i = 0; i < 2; i += 1) {
      await refresh(page, data(null));
      await expect(minimap(page)).toBeVisible();
    }
  });

  test('two refreshes at once give the same as one by one', async ({ page }) => {
    const steps = [data({ mode: 'hover', collapsed: true, size: 's' }), data({ size: 's' })];
    const results = [];
    for (const together of [true, false]) {
      await load(page, data());
      await click(page, 'sizeButton');
      if (together) await refresh(page, ...steps);
      else for (const step of steps) await refresh(page, step);
      results.push(await state(page));
      await refresh(page, data({ size: 's' }));
      results.push(await state(page));
    }
    expect(results).toEqual(Array(4).fill(expected('always', true, false, 's')));
  });
});

test('a minimap that the page hid stays hidden, until the page shows it', async ({ page }) => {
  await load(page, data());
  const setMode = (mode) =>
    page.evaluate((value) => {
      window.flowDashboard.setDashboardProperty(
        window.dashboard,
        'data.settings.minimap.mode',
        value,
      );
    }, mode);
  const icon = page.locator('#graph-host .minimap-collapsed-icon');
  await setMode('hidden');
  for (const settings of [NONE, { size: 's' }, { size: 's' }]) {
    await refresh(page, data(settings));
    await expect(minimap(page)).toBeHidden();
    await expect(icon).toBeHidden();
  }
  await setMode('hover');
  await expect(icon).toBeVisible();
  await setMode('always');
  await expect(minimap(page)).toBeVisible();
  expect(await state(page)).toEqual(expected('always', true, false, 's'));
});

test('data that turns off a minimap that the page hid removes it', async ({ page }) => {
  await load(page, data());
  await page.evaluate(() => {
    const path = 'data.settings.minimap.mode';
    window.flowDashboard.setDashboardProperty(window.dashboard, path, 'hidden');
  });
  await refresh(page, data({ mode: 'disabled' }));
  await expect(cockpit(page)).toHaveCount(0);
});

test('a minimap that the page hid stays hidden when new data opens it', async ({ page }) => {
  await load(page, data({ mode: 'hover', collapsed: true }));
  await page.evaluate(() => {
    const path = 'data.settings.minimap.mode';
    window.flowDashboard.setDashboardProperty(window.dashboard, path, 'hidden');
  });
  await refresh(page, data({ mode: 'hover', collapsed: false }));
  await expect(cockpit(page)).toHaveCount(1);
  await expect(minimap(page)).toBeHidden();
});
