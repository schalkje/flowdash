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

/**
 * Follows the url(#id) references of a minimap the way the browser does: the
 * first match in the document wins, whichever dashboard it belongs to.
 */
function viewportState(cockpit) {
  return cockpit.evaluate((node) => {
    const resolve = (selector, attribute) => {
      const value = node.querySelector(selector)?.getAttribute(attribute);
      return value ? document.getElementById(value.match(/#([^)"']+)/)[1]) : null;
    };
    const box = (element) =>
      ['x', 'y', 'width', 'height'].map((name) => Number(element.getAttribute(name)));
    const mask = resolve('.eye', 'mask');
    const clip = resolve('.minimap-color', 'clip-path');
    const filter = resolve('.minimap-gray', 'filter');
    return {
      iris: box(node.querySelector('.iris')),
      mask: box(mask.querySelector('.minimap-pupil')),
      clip: clip && box(clip.querySelector('rect')),
      ownReferences: [mask, clip, filter].filter(Boolean).map((element) => node.contains(element)),
    };
  });
}

for (const theme of ['light', 'cyberpunk']) {
  test(`each minimap highlights its own viewport (${theme})`, async ({ page }) => {
    await loadDashboard(page, data());
    await page.evaluate(
      async ({ one, two, themeName }) => {
        // The minimap reads the theme when it is built.
        document.documentElement.setAttribute('data-theme', themeName);
        await window.buildDashboard(one);
        const host = document.createElement('div');
        host.innerHTML = '<svg id="second-graph" class="canvas" width="800" height="600"></svg>';
        host.id = 'second-host';
        document.body.appendChild(host);
        window.second = new window.flowDashboard.Dashboard(two);
        await window.second.initialize('#second-graph');
      },
      { one: data('One'), two: data('Two'), themeName: theme },
    );
    const first = page.locator('#graph-host .zoom-cockpit');
    const second = page.locator('#second-host .zoom-cockpit');
    await expect(first.locator('.iris')).toHaveCount(1);
    await expect(second.locator('.iris')).toHaveCount(1);
    await expect(second.locator('.minimap-color')).toHaveCount(theme === 'cyberpunk' ? 1 : 0);
    const firstBefore = await viewportState(first);
    const secondBefore = await viewportState(second);

    await page.evaluate(() => {
      const { svg, zoom } = window.second.main;
      svg.call(zoom.transform, window.d3.zoomIdentity.translate(60, 40).scale(2));
    });

    await expect
      .poll(async () => (await viewportState(second)).iris)
      .not.toEqual(secondBefore.iris);
    const after = await viewportState(second);
    expect(after.mask).toEqual(after.iris);
    if (theme === 'cyberpunk') expect(after.clip).toEqual(after.iris);
    expect(after.ownReferences).not.toContain(false);
    expect(await viewportState(first)).toEqual(firstBefore);
  });
}

test('a rebuild that fails does not leave the old minimap behind', async ({ page }) => {
  await loadDashboard(page, data());
  const cockpit = page.locator('#graph-host .zoom-cockpit');
  await expect(cockpit).toHaveCount(1);

  const failed = await page.evaluate(async (input) => {
    delete input.edges;
    try {
      await window.buildDashboard(input);
      return false;
    } catch {
      return true;
    }
  }, data('Broken'));
  expect(failed).toBe(true);
  await expect(cockpit).toHaveCount(0);
});

test('a collapsed minimap shows the new graph when expanded after setData', async ({ page }) => {
  await page.clock.install();
  await loadDashboard(page, data('Old'));
  const minimap = page.locator('#graph-host .zoom-cockpit .minimap');
  await page.clock.runFor(100);
  await expect(minimap).toContainText('Old');

  await page.evaluate(async (input) => {
    window.dashboard.minimap.setCollapsed(true);
    input.settings.minimap.collapsed = true;
    await window.dashboard.setData(input);
  }, data('New'));
  await page.clock.runFor(1000);
  await page.evaluate(() => window.dashboard.minimap.setCollapsed(false));
  await page.clock.runFor(100);
  await expect(minimap).toContainText('New');
  await expect(minimap).not.toContainText('Old');
});

test('the viewport box follows the pointer after setData changes the graph size', async ({
  page,
}) => {
  const small = data('Small');
  const wide = data('Wide');
  small.settings.minimap.pinned = true;
  wide.settings.minimap.pinned = true;
  for (let i = 0; i < 16; i++) {
    wide.nodes[0].children.push({
      id: `extra-${i}`,
      label: `Extra ${i}`,
      type: 'Lane',
      children: [{ id: `extra-leaf-${i}`, label: `E${i}`, type: 'Node' }],
    });
  }
  await loadDashboard(page, small);
  const cockpit = page.locator('#graph-host .zoom-cockpit');
  await expect(cockpit.locator('.minimap')).toContainText('Small');
  await page.evaluate((input) => window.dashboard.setData(input), wide);
  await expect(cockpit.locator('.minimap')).toContainText('Wide');
  // The loading overlay covers the minimap until loading has finished.
  await expect(page.locator('.flowdash-loading-container:visible')).toHaveCount(0);

  const iris = cockpit.locator('.iris');
  const left = () => iris.evaluate((node) => node.getBoundingClientRect().left);
  // The background fills the visible part of the minimap.
  const map = await cockpit.locator('.background').boundingBox();
  const x = map.x + map.width / 2;
  const y = map.y + map.height / 2;
  const before = await left();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y, { steps: 5 });
  await page.mouse.up();
  const moved = (await left()) - before;
  expect(moved).toBeGreaterThan(27);
  expect(moved).toBeLessThan(33);
});

/** Loads a dashboard, zoomed in, and gives the middle of its minimap in the page. */
async function loadZoomedIn(page) {
  const input = data();
  input.settings.minimap.pinned = true;
  await loadDashboard(page, input);
  // The loading overlay covers the minimap until loading has finished.
  await expect(page.locator('.flowdash-loading-container:visible')).toHaveCount(0);
  await zoomTo(page, 2);
  await expectBoxShowsView(page);
  const map = await page.locator('#graph-host .zoom-cockpit .background').boundingBox();
  return { x: map.x + map.width / 2, y: map.y + map.height / 2 };
}

const zoomTo = (page, k) =>
  page.evaluate((k) => {
    const { svg, zoom } = window.dashboard.main;
    svg.call(zoom.transform, window.d3.zoomIdentity.scale(k));
  }, k);

/** The middle of the main view, in the coordinates of the graph, and the scale of the minimap. */
const center = (page) =>
  page.evaluate(() => {
    const { k, x, y } = window.dashboard.main.transform;
    return { x: -x / k, y: -y / k, scale: window.dashboard.minimap.scale };
  });

/** Checks that the main view moved as far as the pointer did in the minimap. */
async function expectMoved(page, start, dx, dy) {
  const now = await center(page);
  expect((now.x - start.x) * start.scale).toBeCloseTo(dx, 1);
  expect((now.y - start.y) * start.scale).toBeCloseTo(dy, 1);
}

/** Waits until the box in the minimap shows the same area as the main view. */
const expectBoxShowsView = (page) =>
  expect
    .poll(() =>
      page.evaluate(() => {
        const { width, height, transform } = window.dashboard.main;
        const { k, x, y } = transform;
        const box = document.querySelector('#graph-host .zoom-cockpit .iris');
        const expected = {
          x: -(x + width / 2) / k,
          y: -(y + height / 2) / k,
          width: width / k,
          height: height / k,
        };
        return Math.max(
          ...Object.entries(expected).map(([name, value]) =>
            Math.abs(Number(box.getAttribute(name)) - value),
          ),
        );
      }),
    )
    .toBeLessThan(0.01);

/** Holds back animation frames, as a slow machine does. */
const holdFrames = (page) =>
  page.evaluate(() => {
    const request = window.requestAnimationFrame;
    window.heldFrames = [];
    window.requestAnimationFrame = (callback) => window.heldFrames.push(callback);
    window.releaseFrames = () => {
      window.requestAnimationFrame = request;
      window.heldFrames.forEach((callback) => callback(performance.now()));
    };
  });
const frameHeld = (page) => page.waitForFunction(() => window.heldFrames.length > 0);

test('a drag step that lands while an update of the minimap waits is not lost', async ({
  page,
}) => {
  const { x, y } = await loadZoomedIn(page);
  const start = await center(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await holdFrames(page);
  await page.mouse.move(x + 15, y + 5);
  await frameHeld(page);
  await page.mouse.move(x + 30, y + 10);
  // Only the frame of the first step: that of the second one comes later
  await page.evaluate(() => window.heldFrames.shift()(performance.now()));
  await page.mouse.move(x + 45, y + 15);
  await page.evaluate(() => window.releaseFrames());
  await page.mouse.up();
  await expectMoved(page, start, 45, 15);
  await expectBoxShowsView(page);
});

test('a drag right after a zoom goes on from the main view', async ({ page }) => {
  const { x, y } = await loadZoomedIn(page);
  await page.mouse.move(x, y);
  await holdFrames(page);
  await zoomTo(page, 4);
  await frameHeld(page);
  const start = await center(page);
  await page.mouse.down();
  await page.mouse.move(x + 15, y + 5);
  await page.evaluate(() => window.releaseFrames());
  await page.mouse.up();
  await expectMoved(page, start, 15, 5);
  await expectBoxShowsView(page);
});

test('a drag of many steps moves the main view as far as the pointer', async ({ page }) => {
  const { x, y } = await loadZoomedIn(page);
  const start = await center(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) {
    await page.mouse.move(x + 2 * i, y + i);
    await page.waitForTimeout(10);
  }
  await page.mouse.up();
  await expectMoved(page, start, 40, 20);
  await expectBoxShowsView(page);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });

  test('a minimap opened with a tap closes by itself', async ({ page }) => {
    const input = data();
    input.settings.minimap = {
      enabled: true,
      mode: 'hover',
      collapsed: true,
      touch: { autoHideAfterMs: 1000 },
    };
    await loadDashboard(page, input);
    // The loading overlay covers the minimap until loading has finished.
    await expect(page.locator('.flowdash-loading-container:visible')).toHaveCount(0);
    const collapsed = () => page.evaluate(() => window.dashboard.data.settings.minimap.collapsed);
    expect(await collapsed()).toBe(true);
    const icon = await page.evaluate(() => {
      const box = window.dashboard.minimap.collapsedIcon.node().getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    });
    await page.touchscreen.tap(icon.x, icon.y);
    await expect.poll(collapsed).toBe(false);
    await expect.poll(collapsed, { timeout: 4000 }).toBe(true);
  });
});
