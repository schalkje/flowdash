// A zoom animation and a layout change at the same time (#70).
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { baselineData, loadDashboard } from './helpers/api-hooks.js';
import { settled } from './helpers/canvas.js';

const view = (page) =>
  page.evaluate(() => {
    const { k, x, y } = window.dashboard.main.transform;
    return { k, x, y };
  });

/** Waits for the end of an animation too: on a slow machine the view can pause during one. */
async function still(page) {
  await settled(page);
  await page.waitForFunction(() => !window.dashboard.zoomManager.animation);
  await settled(page);
}

/** Zooms far in, away from the graph, without an animation. */
const zoomIn = (page) =>
  page.evaluate(() => {
    const { svg, zoom } = window.dashboard.main;
    svg.interrupt().call(zoom.transform, window.d3.zoomIdentity.translate(900, 900).scale(5));
  });

/** Loads a dashboard that is past its first layout changes, where the view always goes to the whole graph. */
async function load(page, input = baselineData()) {
  await loadDashboard(page, input);
  await page.evaluate(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    for (let i = 0; i < 4; i++) {
      window.dashboard.onMainDisplayChange();
      await frame();
      await frame();
    }
  });
  await still(page);
}

const background = () =>
  document.querySelector('#graph').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
const node = () => window.dashboard.zoomToNodeById('leaf-a1');
const zoomButton = () => window.dashboard.zoomManager.zoomOut();
const pan = () => {
  window.dashboard.panToBounds({ x: 0, y: 0, width: 1, height: 1 });
};

async function expectSameView(page, expected) {
  await still(page);
  const now = await view(page);
  expect(now.k).toBeCloseTo(expected.k, 3);
  expect(now.x).toBeCloseTo(expected.x, 0);
  expect(now.y).toBeCloseTo(expected.y, 0);
}

for (const [name, start] of Object.entries({ background, node, zoomButton, pan })) {
  for (const delay of [0, 100]) {
    test(`a layout change after ${delay} ms does not stop an animation: ${name}`, async ({
      page,
    }) => {
      await load(page);
      await zoomIn(page);
      await page.evaluate(start);
      await still(page);
      const expected = await view(page);

      await page.evaluate(() => window.dashboard.deselectAll());
      await zoomIn(page);
      // In one call, so that the change always comes during the animation.
      await page.evaluate(`(async () => {
        (${start})();
        await new Promise((resolve) => setTimeout(resolve, ${delay}));
        window.dashboard.onMainDisplayChange();
      })()`);
      await expectSameView(page, expected);
    });
  }
}

test('a double-click right after setData() brings the whole graph into view', async ({ page }) => {
  await load(page);
  await zoomIn(page);
  await page.evaluate(background);
  await still(page);
  const expected = await view(page);

  await zoomIn(page);
  await page.evaluate(async (input) => {
    await window.dashboard.setData(input);
    document.querySelector('#graph').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  }, baselineData());
  await expectSameView(page, expected);
});

test('a refresh with equal data does not stop a zoom that is under way', async ({ page }) => {
  await load(page);
  await zoomIn(page);
  await page.evaluate(background);
  await still(page);
  const expected = await view(page);

  await zoomIn(page);
  await page.evaluate(async (input) => {
    document.querySelector('#graph').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await window.dashboard.setData(input);
  }, baselineData());
  await expectSameView(page, expected);
});

test('data of another size during an animation brings the whole graph into view', async ({
  page,
}) => {
  await load(page);
  const input = baselineData();
  input.nodes[0].children.length = 1;
  await page.evaluate(async (d) => {
    window.dashboard.zoomToNodeById('leaf-a1');
    await window.dashboard.setData(d);
  }, input);
  await expectWholeGraph(page);
});

/** One lane with this many nodes. */
const lane = (count, settings) => ({
  ...baselineData(settings),
  nodes: [
    {
      id: 'lane',
      label: 'lane',
      type: 'lane',
      children: Array.from({ length: count }, (_, i) => ({
        id: `n${i}`,
        label: `n${i}`,
        type: 'rect',
      })),
    },
  ],
});

/** Waits for the `render` event that ends the handling of a layout change. */
const expectLayoutChangeHandled = (page) =>
  page.evaluate(async () => {
    const rendered = new Promise((resolve) => window.dashboard.once('render', resolve));
    window.dashboard.onMainDisplayChange();
    await rendered;
  });

async function expectWholeGraph(page) {
  await still(page);
  const fit = await page.evaluate(() => {
    const { k, x, y } = window.dashboard.zoomManager.recomputeBaselineFit().fitTransform;
    return { k, x, y };
  });
  await expectSameView(page, fit);
}

test('small changes that add up during an animation bring the whole graph into view', async ({
  page,
}) => {
  await load(page, lane(6));
  await page.evaluate(
    async (steps) => {
      // Slow, so that every change comes before the end
      const { zoomManager } = window.dashboard;
      zoomManager.animateView(6000, window.dashboard.main.zoom.scaleBy, 0.8);
      for (const input of steps) {
        await window.dashboard.setData(input);
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }
    },
    [7, 8, 9].map((count) => lane(count)),
  );
  await expectWholeGraph(page);
});

test('a small change during the first zoom after loading brings the whole graph into view', async ({
  page,
}) => {
  await loadDashboard(page, lane(10, { zoomToRoot: true }));
  await page.waitForFunction(() => window.dashboard.zoomManager.animation);
  await page.evaluate((d) => window.dashboard.setData(d), lane(12, { zoomToRoot: true }));
  await expectWholeGraph(page);
});

const reset = () => window.dashboard.zoomReset();
const minimapOn = { minimap: { enabled: true, mode: 'always' } };

for (const [name, start] of Object.entries({ background, reset })) {
  for (const settings of [undefined, minimapOn]) {
    for (const from of ['the whole graph', 'close by']) {
      const title = `${name} from ${from}${settings ? ', with a minimap' : ''}`;
      test(`a zoom to the whole graph follows a small change: ${title}`, async ({ page }) => {
        await load(page, lane(10, settings));
        if (from === 'close by') await zoomIn(page);
        // Slow, so that the change comes before the end
        await page.evaluate(() => {
          const { zoomManager } = window.dashboard;
          const animate = zoomManager.animateView.bind(zoomManager);
          zoomManager.animateView = (duration, ...rest) => {
            zoomManager.animateView = animate;
            return animate(duration * 5, ...rest);
          };
        });
        await page.evaluate(
          `(async () => {
            (${start})();
            await new Promise((resolve) => setTimeout(resolve, 150));
            await window.dashboard.setData(${JSON.stringify(lane(12, settings))});
          })()`,
        );
        await expectWholeGraph(page);
      });
    }
  }
}

/** Starts a slow Zoom Reset from close by, and changes the size of the graph at each given moment. */
const resetWithChanges = (page, changes) =>
  page.evaluate(async (changes) => {
    const { dashboard } = window;
    const { main, zoomManager } = dashboard;
    const box = dashboard.getContentBBox();
    let size = 1;
    dashboard.getContentBBox = () => ({ ...box, height: box.height * size });
    zoomManager.animateToFit(2000);
    const start = performance.now();
    const levels = [];
    for (let now = 0; now < 2500; now = performance.now() - start) {
      while (changes.length && changes[0].at <= now) {
        size = changes.shift().size;
        zoomManager.handleLayoutChange();
      }
      await new Promise((resolve) => requestAnimationFrame(resolve));
      levels.push({ part: (performance.now() - start) / 2000, k: main.transform.k });
    }
    return { levels, end: { ...main.transform }, fit: { ...main.fitTransform } };
  }, changes);

test('a zoom to the whole graph follows a change after changes too small to see', async ({
  page,
}) => {
  await load(page, lane(10));
  await zoomIn(page);
  const { end, fit } = await resetWithChanges(page, [
    ...Array.from({ length: 8 }, (_, i) => ({ at: 100 + i * 50, size: 1 + (i + 1) * 0.0009 })),
    { at: 800, size: 1.2 },
  ]);
  expect(end.k).toBeCloseTo(fit.k, 3);
  expect(end.y).toBeCloseTo(fit.y, 0);
});

test('a zoom to the whole graph keeps moving while the graph keeps changing', async ({ page }) => {
  await load(page, lane(10));
  await zoomIn(page);
  const changes = Array.from({ length: 95 }, (_, i) => ({ at: i * 16, size: 1 + i * 0.002 }));
  const { levels, end, fit } = await resetWithChanges(page, changes);
  const late = levels.find(({ part }) => part > 0.75);
  expect(late.k).toBeLessThan(fit.k + (5 - fit.k) / 2);
  expect(end.k).toBeCloseTo(fit.k, 3);
});

test('a pan keeps its zoom level when the whole graph is in view and grows', async ({ page }) => {
  await load(page, lane(10));
  const before = await view(page);
  const result = await page.evaluate(async (input) => {
    const { dashboard } = window;
    const panned = dashboard.panToBounds({ x: 0, y: 0, width: 1, height: 1 });
    await dashboard.setData(input);
    await panned;
    return { animating: !!dashboard.zoomManager.animation, k: dashboard.main.transform.k };
  }, lane(12));
  expect(result.animating).toBe(false);
  expect(result.k).toBeCloseTo(before.k, 3);
});

test('Zoom Reset goes on when the minimap was being zoomed', async ({ page }) => {
  await load(page, lane(10, minimapOn));
  await page.evaluate(async () => {
    const { minimap } = window.dashboard;
    minimap.svg.transition().duration(2000).call(minimap.zoom.scaleBy, 3);
    await new Promise((resolve) => setTimeout(resolve, 200));
    window.dashboard.zoomReset();
  });
  await expectWholeGraph(page);
});

/** Waits for the animation, and compares the view with the size that the graph and the page have now. */
async function expectFitsNow(page) {
  await still(page);
  const { now, fit } = await page.evaluate(() => {
    const { main, zoomManager } = window.dashboard;
    const box = window.dashboard.getContentBBox();
    return { now: { ...main.transform }, fit: zoomManager.computeFit(box).fitTransform };
  });
  expect(now.k).toBeCloseTo(fit.k, 3);
  expect(now.x).toBeCloseTo(fit.x, 0);
  expect(now.y).toBeCloseTo(fit.y, 0);
}

const fullscreen = (page) =>
  page.evaluate(() => document.querySelector('.fullscreen-toggle').click());

for (const [name, start] of Object.entries({ background, reset })) {
  test(`a zoom just after loading goes to the whole graph: ${name}`, async ({ page }) => {
    await loadDashboard(page, baselineData());
    await page.evaluate(`(${start})()`);
    await expectFitsNow(page);
  });

  test(`a zoom after leaving fullscreen goes to the whole graph: ${name}`, async ({ page }) => {
    await load(page);
    await fullscreen(page);
    await fullscreen(page);
    await page.evaluate(`(${start})()`);
    await expectFitsNow(page);
  });

  for (const settings of [undefined, minimapOn]) {
    for (const resize of ['window', 'fullscreen', 'leaving fullscreen']) {
      const title = `${name}, ${resize}${settings ? ', with a minimap' : ''}`;
      test(`a resize does not stop a zoom to the whole graph: ${title}`, async ({ page }) => {
        await load(page, baselineData(settings));
        if (resize === 'leaving fullscreen') await fullscreen(page);
        await zoomIn(page);
        await page.evaluate(
          `(async () => {
            (${start})();
            await new Promise((resolve) => setTimeout(resolve, 150));
            if (${resize === 'window'}) {
              document.querySelector('#graph').style.width = '500px';
              window.dispatchEvent(new Event('resize'));
            } else document.querySelector('.fullscreen-toggle').click();
          })()`,
        );
        await expectFitsNow(page);
      });
    }
  }
}

/** Loads the same data again, and calls a function at each pause in the loading, in the page. */
const refreshAndAtEachPause = (page, input, atPause) =>
  page.evaluate(
    `(async () => {
      const { dashboard } = window;
      const pause = dashboard._yieldToMain;
      const results = [];
      dashboard._yieldToMain = async function (...args) {
        if (dashboard._initialLoading) results.push(await (${atPause})(results.length));
        return pause.apply(this, args);
      };
      await dashboard.setData(${JSON.stringify(input)});
      dashboard._yieldToMain = pause;
      return results;
    })()`,
  );

for (const from of ['the whole graph', 'close by']) {
  test(`Zoom Reset during loading ends with the whole graph: from ${from}`, async ({ page }) => {
    await load(page, lane(10));
    if (from === 'close by') await zoomIn(page);
    const fit = await page.evaluate(() => window.dashboard.main.fitK);
    const levels = await refreshAndAtEachPause(page, lane(10), async () => {
      await window.dashboard.zoomManager.animateToFit(50);
      return window.dashboard.main.transform.k;
    });
    expect(levels.length).toBeGreaterThan(2);
    for (const level of levels) expect(level).toBeCloseTo(fit, 3);
    await expectFitsNow(page);
  });
}

for (const resize of ['leaving fullscreen', 'window']) {
  test(`a resize during loading keeps the zoom level: ${resize}`, async ({ page }) => {
    await load(page, lane(10));
    if (resize === 'leaving fullscreen') await fullscreen(page);
    await zoomIn(page);
    await refreshAndAtEachPause(
      page,
      lane(10),
      resize === 'window'
        ? () => window.dispatchEvent(new Event('resize'))
        : (count) => count === 1 && document.querySelector('.fullscreen-toggle').click(),
    );
    await still(page);
    expect((await view(page)).k).toBeCloseTo(5, 3);
  });
}

test('Zoom Reset does not jump when there is a minimap', async ({ page }) => {
  await load(page, lane(10, minimapOn));
  await zoomIn(page);
  const levels = await page.evaluate(async () => {
    const { main } = window.dashboard;
    const result = [];
    window.dashboard.zoomReset();
    for (const end = performance.now() + 1000; performance.now() < end; ) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      result.push(main.transform.k);
    }
    return result;
  });
  const fit = await page.evaluate(() => window.dashboard.main.fitK);
  // d3 zooms out a little on its way, to travel; the jump went to 1, far below.
  expect(Math.min(...levels)).toBeGreaterThan(fit * 0.9);
  expect(levels.at(-1)).toBeCloseTo(fit, 3);
});

for (const [title, refreshed, place] of [
  ['', false, 0.5],
  [', also after a refresh', true, 0.5],
  [', away from its center', false, 0.1],
]) {
  test(`a wheel on the minimap goes on from the view${title}`, async ({ page }) => {
    await load(page, lane(10, minimapOn));
    await zoomIn(page);
    if (refreshed) await page.evaluate((d) => window.dashboard.setData(d), lane(10, minimapOn));
    await still(page);
    const before = await view(page);
    // Not with the mouse: for some seconds after a refresh, the loading message covers the graph.
    await page.evaluate((place) => {
      const svg = window.dashboard.minimap.svg.node();
      const { x, y, width, height } = svg.getBoundingClientRect();
      const at = { clientX: x + width * place, clientY: y + height * place };
      svg.dispatchEvent(new WheelEvent('wheel', { deltaY: 20, bubbles: true, ...at }));
    }, place);
    await expect.poll(async () => (await view(page)).k).toBeLessThan(4.99);
    const after = await view(page);
    expect(after.k).toBeGreaterThan(4);
    expect(after.x / after.k).toBeCloseTo(before.x / before.k, 1);
    expect(after.y / after.k).toBeCloseTo(before.y / before.k, 1);
  });
}

for (const [name, start] of Object.entries({ zoomButton, pan })) {
  test(`data of another size just before an animation brings the whole graph into view: ${name}`, async ({
    page,
  }) => {
    await load(page, lane(12));
    await page.evaluate(
      `(async () => {
        await window.dashboard.setData(${JSON.stringify(lane(2))});
        (${start})();
      })()`,
    );
    await expectWholeGraph(page);
  });
}

test('an animation that starts while equal data loads goes on', async ({ page }) => {
  await load(page);
  await zoomIn(page);
  await page.evaluate(async (input) => {
    const loading = window.dashboard.setData(input);
    for (let i = 0; i < 2; i++) await new Promise((resolve) => setTimeout(resolve));
    window.dashboard.zoomManager.zoomOut();
    await loading;
  }, baselineData());
  await still(page);
  expect((await view(page)).k).toBeCloseTo(4, 3);
});

test('without an animation, a layout change keeps the zoom level and centres the graph', async ({
  page,
}) => {
  await load(page);
  // Also after an animation that ended and one that was stopped
  await page.evaluate(background);
  await still(page);
  await page.evaluate(background);
  await zoomIn(page);
  const { x, y } = await page.evaluate(() => {
    const { x, y, width, height } = window.dashboard.getContentBBox();
    window.dashboard.onMainDisplayChange();
    return { x: -5 * (x + width / 2), y: -5 * (y + height / 2) };
  });
  await expectSameView(page, { k: 5, x, y });
});

for (const gesture of ['wheel', 'drag']) {
  test(`a ${gesture} of the user still stops an animation`, async ({ page }) => {
    await load(page);
    const box = await page.locator('#graph').boundingBox();
    await page.mouse.move(box.x + 10, box.y + 10);
    await zoomIn(page);
    await page.evaluate(background);
    if (gesture === 'wheel') {
      await page.mouse.wheel(0, 1);
    } else {
      await page.mouse.down();
      await page.mouse.move(box.x + 12, box.y + 10);
      await page.mouse.up();
    }
    await page.waitForTimeout(50); // the browser has handled the gesture
    const stopped = await view(page);
    await page.waitForTimeout(700); // longer than the animation
    expect(await view(page)).toEqual(stopped);
  });
}

// Real data: with some of it, the box of the outermost node differs from the size of the graph.
const demoData = (name) => {
  const data = JSON.parse(readFileSync(`dashboard/data/${name}.json`, 'utf8'));
  return { ...data, settings: { ...data.settings, zoomToRoot: false } };
};

/** Goes to a zoom level at once, with the middle of the graph in view. */
const zoomTo = (page, level) =>
  page.evaluate((k) => {
    const { svg, zoom } = window.dashboard.main;
    svg.interrupt().call(zoom.transform, window.d3.zoomIdentity.scale(k));
  }, level);

/** Makes the next animation slow, so that a change comes before its end. */
const slowDown = () => {
  const { zoomManager } = window.dashboard;
  const animate = zoomManager.animateView.bind(zoomManager);
  zoomManager.animateView = (duration, ...rest) => {
    zoomManager.animateView = animate;
    return animate(duration * 5, ...rest);
  };
};

/** The view after a double-click on the background from close by, or while a function runs. */
async function doubleClick(page, during) {
  await page.evaluate(() => window.dashboard.deselectAll());
  await zoomIn(page);
  await page.evaluate(
    `(async () => {
      if (${!!during}) (${slowDown})();
      (${background})();
      if (${!!during}) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        await (${during})();
      }
    })()`,
  );
  await still(page);
  return view(page);
}

/** Draws the outermost node 20% larger, as other data or a theme can. */
const grow = () => {
  const { root } = window.dashboard.main;
  const element = root.element.node();
  const { x, y, width, height } = element.getBBox();
  element.getBBox = () => ({
    x: x - width * 0.1,
    y: y - height * 0.1,
    width: width * 1.2,
    height: height * 1.2,
  });
  // A collapsed node has a size of its own
  const [effectiveWidth, effectiveHeight] = [root.getEffectiveWidth(), root.getEffectiveHeight()];
  root.getEffectiveWidth = () => effectiveWidth * 1.2;
  root.getEffectiveHeight = () => effectiveHeight * 1.2;
  window.dashboard.onMainDisplayChange();
};

// The zoom level of a double-click, measured before #75
for (const [name, k] of Object.entries({
  'dwh-1': 1.706,
  'dwh-2': 1.736,
  'dwh-3': 0.962,
  'dwh-4': 0.962,
  'dwh-5': 0.962,
  'adapter-1': 7.291,
  'dwh-tiny': 5.648,
  'lane-small': 2.118,
})) {
  test(`a double-click on the background follows the graph: ${name}`, async ({ page }) => {
    await load(page, demoData(name));
    const before = await doubleClick(page);
    expect.soft(before.k).toBeCloseTo(k, 2);

    const during = await doubleClick(page, grow);
    expect(during.k).toBeLessThan(before.k * 0.9);
    const after = await doubleClick(page);
    await expectSameView(page, during);
    expect(after.k).toBeCloseTo(during.k, 3);
  });
}

/** Refreshes with the same data, with a layout change at each pause in the loading or just before. */
const refreshDuringChanges = (page, input, when) =>
  page.evaluate(
    async ([input, when]) => {
      const { dashboard } = window;
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const pause = dashboard._yieldToMain;
      const hide = dashboard.hideLoading;
      const result = { pauses: 0, hiddenDuring: 0, hiddenAfter: 0 };
      let loading = true;
      dashboard._yieldToMain = async function (...args) {
        result.pauses++;
        if (when === 'at each pause') dashboard.onMainDisplayChange();
        if (when) await frame();
        return pause.apply(this, args);
      };
      dashboard.hideLoading = function (...args) {
        result[loading ? 'hiddenDuring' : 'hiddenAfter']++;
        return hide.apply(this, args);
      };
      if (when === 'just before') dashboard.onMainDisplayChange();
      await dashboard.setData(input);
      loading = false;
      await dashboard.afterRender();
      dashboard._yieldToMain = pause;
      dashboard.hideLoading = hide;
      const { k, x, y } = dashboard.main.transform;
      return { ...result, k, x, y };
    },
    [input, when],
  );

for (const name of [
  'dwh-1',
  'dwh-2',
  'dwh-3',
  'dwh-4',
  'dwh-5',
  'adapter-1',
  'dwh-tiny',
  'lane-small',
]) {
  for (const from of ['the whole graph', 'close by']) {
    test(`layout changes do not disturb a refresh: ${name}, from ${from}`, async ({ page }) => {
      await load(page, demoData(name));
      const fit = await page.evaluate(() => window.dashboard.main.fitK);
      const level = from === 'close by' ? 1.5 : fit;
      await zoomTo(page, level);
      const expected = await refreshDuringChanges(page, demoData(name));
      expect(expected.k).toBeCloseTo(level, 3);

      for (const when of ['at each pause', 'just before']) {
        await zoomTo(page, level);
        const result = await refreshDuringChanges(page, demoData(name), when);
        expect(result.pauses).toBeGreaterThan(4);
        expect.soft(result).toMatchObject({ hiddenDuring: 0, hiddenAfter: 1 });
        expect(result.k).toBeCloseTo(expected.k, 3);
        expect(result.x).toBeCloseTo(expected.x, 0);
        expect(result.y).toBeCloseTo(expected.y, 0);
      }
    });
  }
}

test('two refreshes at the same time end with the whole graph in the page', async ({ page }) => {
  await load(page, lane(3));
  await page.evaluate(
    async ([first, second]) => {
      const { dashboard } = window;
      const refreshes = [dashboard.setData(first)];
      await new Promise((resolve) => setTimeout(resolve));
      refreshes.push(dashboard.setData(second));
      await Promise.all(refreshes);
      await dashboard.afterRender();
    },
    [lane(4), lane(10)],
  );
  await expectLayoutChangeHandled(page);
  await expectWholeGraph(page);
});

test('a refresh that fails does not end a batch', async ({ page }) => {
  await load(page);
  const renders = await page.evaluate(async () => {
    const { dashboard } = window;
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    let renders = 0;
    dashboard.on('render', () => renders++);
    await dashboard.batch(async () => {
      await dashboard.setData({}).catch(() => {});
      dashboard.onMainDisplayChange();
      await frame();
      await frame();
      if (renders) throw new Error('the batch did not hold back a layout change');
    });
    return renders;
  });
  expect(renders).toBeGreaterThan(0);
});

test('a refresh that fails leaves another one alone', async ({ page }) => {
  await load(page);
  const suspended = await page.evaluate(
    async ([failing, input]) => {
      const { dashboard } = window;
      const initialize = dashboard._initializeNodesWithProgress;
      const suspended = [];
      dashboard._initializeNodesWithProgress = function (root) {
        const { init } = root;
        root.init = function (...args) {
          suspended.push(dashboard._suspendDisplayChange);
          return init.apply(this, args);
        };
        return initialize.call(this, root);
      };
      // The second one starts later each time, so that the first one fails at each of its steps
      for (let pauses = 1; pauses < 7; pauses++) {
        const failed = dashboard.setData(structuredClone(failing)).catch(() => {});
        for (let i = 0; i < pauses; i++) await new Promise((resolve) => setTimeout(resolve));
        await dashboard.setData(structuredClone(input));
        await failed;
      }
      return suspended;
    },
    [{ nodes: lane(3).nodes }, lane(10)],
  );
  expect(suspended.length).toBeGreaterThan(6);
  expect(suspended).not.toContain(false);
  await expectLayoutChangeHandled(page);
  await expectWholeGraph(page);
});

test('the loading message stays when a refresh follows an earlier one', async ({ page }) => {
  await load(page);
  const message = page.locator('.flowdash-loading');
  await page.evaluate(async (input) => {
    const { dashboard } = window;
    await dashboard.setData({}).catch(() => {});
    // Longer than the 3 seconds that the end of a message stays
    const pause = dashboard._yieldToMain;
    dashboard._yieldToMain = async function (...args) {
      dashboard._yieldToMain = pause;
      await new Promise((resolve) => setTimeout(resolve, 3500));
      window.shownDuring = document.querySelector('.flowdash-loading').checkVisibility();
      return pause.apply(this, args);
    };
    await dashboard.setData(input);
  }, lane(3));
  expect(await page.evaluate(() => window.shownDuring)).toBe(true);
  await expect(message).toBeHidden();
});

// Without nodes it fails at once, without edges after the nodes are made. An unknown type gives no node.
for (const [name, input] of Object.entries({
  'at once': {},
  halfway: { nodes: lane(3).nodes },
  'on a node type': { nodes: [{ id: 'a', label: 'a', type: 'unknown' }], edges: [] },
})) {
  test(`a refresh that fails ${name} does not stop later layout changes`, async ({ page }) => {
    await load(page);
    const rejected = await page.evaluate(async (input) => {
      const { dashboard } = window;
      dashboard.onMainDisplayChange();
      const { fitK } = dashboard.main;
      const failed = await dashboard.setData(input).then(
        () => false,
        () => true,
      );
      dashboard.zoomManager.recomputeBaselineFit();
      return { failed, loading: dashboard._initialLoading, change: dashboard.main.fitK / fitK };
    }, input);
    expect(rejected).toEqual({ failed: true, loading: false, change: 1 });
    await expect(page.locator('.flowdash-loading')).toBeHidden();
    await expectLayoutChangeHandled(page);

    await page.evaluate((input) => window.dashboard.setData(input), lane(10));
    await expectLayoutChangeHandled(page);
    await expectWholeGraph(page);
  });
}

test('a double-click on the background follows a resize', async ({ page }) => {
  await load(page, demoData('dwh-2'));
  const during = await doubleClick(page, () => {
    document.querySelector('#graph').style.width = '500px';
    window.dispatchEvent(new Event('resize'));
  });
  await doubleClick(page);
  await expectSameView(page, during);
});

test('a double-click while data loads goes to the whole graph', async ({ page }) => {
  await load(page, demoData('dwh-2'));
  const expected = await doubleClick(page);
  await zoomIn(page);
  const levels = await refreshAndAtEachPause(page, demoData('dwh-2'), async () => {
    document.querySelector('#graph').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    while (window.dashboard.zoomManager.animation) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    return window.dashboard.main.transform.k;
  });
  expect(levels.length).toBeGreaterThan(2);
  for (const level of levels) expect(level).toBeCloseTo(expected.k, 3);
});

test('a second double-click uses the size that the graph has now', async ({ page }) => {
  await load(page, demoData('dwh-2'));
  const before = await doubleClick(page);
  await page.evaluate(grow);
  await still(page);
  await page.evaluate(background);
  await still(page);
  const second = await view(page);
  expect(second.k).toBeLessThan(before.k * 0.9);
  await doubleClick(page);
  await expectSameView(page, second);
});

test('a second double-click fits a graph that became small after one from far away', async ({
  page,
}) => {
  await load(page, demoData('dwh-2'));
  const whole = await doubleClick(page);
  await page.evaluate(() => window.dashboard.deselectAll());
  await zoomTo(page, 0.1);
  await page.evaluate(background);
  await still(page);
  await page.evaluate(() => {
    const element = window.dashboard.main.root.element.node();
    const { x, y, width, height } = element.getBBox();
    element.getBBox = () => ({
      x: x + width / 4,
      y: y + height / 4,
      width: width / 2,
      height: height / 2,
    });
    window.dashboard.onMainDisplayChange();
  });
  await still(page);
  await page.evaluate(background);
  await still(page);
  expect((await view(page)).k).toBeGreaterThan(whole.k * 1.9);
});

test('a double-click does not zoom in on nothing while the graph is replaced', async ({ page }) => {
  await load(page, demoData('dwh-2'));
  await zoomIn(page);
  await page.evaluate(slowDown);
  const highest = await page.evaluate(async (input) => {
    const { dashboard } = window;
    // A frame at each pause in the loading, so that a layout change also comes without a graph
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const pause = dashboard._yieldToMain;
    let highest = 0;
    let withoutGraph = false;
    dashboard._yieldToMain = async function (...args) {
      dashboard.onMainDisplayChange();
      withoutGraph ||= !dashboard.main.root.element.node().isConnected;
      await frame();
      await frame();
      highest = Math.max(highest, dashboard.main.transform.k);
      return pause.apply(this, args);
    };
    document.querySelector('#graph').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await frame();
    await dashboard.setData(input);
    dashboard._yieldToMain = pause;
    return withoutGraph && highest;
  }, demoData('dwh-2'));
  expect(highest).toBeGreaterThan(0);
  expect(highest).toBeLessThan(5.01);
});

test('the selection rectangle has the size that a second double-click zooms to', async ({
  page,
}) => {
  const input = demoData('dwh-2');
  input.settings.showBoundingBox = true;
  await load(page, input);
  for (const k of [5, 0.1]) {
    await zoomTo(page, k);
    await page.evaluate(background);
    await still(page);
  }
  const { rectangle, root } = await page.evaluate(() => {
    const size = (selection) => {
      const { width, height } = selection.node().getBBox();
      return { width, height };
    };
    const { container, root } = window.dashboard.main;
    return { rectangle: size(container.select('.boundingBox')), root: size(root.element) };
  });
  expect(Math.abs(rectangle.width - root.width)).toBeLessThan(10);
  expect(Math.abs(rectangle.height - root.height)).toBeLessThan(10);
});

for (const name of ['dwh-1', 'dwh-2', 'adapter-1', 'dwh-tiny']) {
  test(`a double-click from far away fits the whole graph: ${name}`, async ({ page }) => {
    await load(page, demoData(name));
    const { k } = await doubleClick(page);
    for (const again of [false, true]) {
      if (!again) await page.evaluate(() => window.dashboard.deselectAll());
      await zoomTo(page, 0.1);
      await page.evaluate(background);
      await still(page);
      // Chromium measures text a little wider when it is small
      expect(Math.abs((await view(page)).k / k - 1)).toBeLessThan(0.02);
    }
  });
}

test('a double-click ends right when the page hides the dashboard meanwhile', async ({ page }) => {
  await load(page, demoData('dwh-2'));
  const expected = await doubleClick(page);
  const hidden = await doubleClick(page, () => {
    document.querySelector('#graph').style.display = 'none';
    window.dashboard.onMainDisplayChange();
  });
  expect(hidden.k).toBeCloseTo(expected.k, 3);
});
