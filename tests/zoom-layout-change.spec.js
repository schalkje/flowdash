// A zoom animation and a layout change at the same time (#70).
import { expect, test } from '@playwright/test';
import { baselineData, loadDashboard } from './helpers/api-hooks.js';
import { settled } from './helpers/canvas.js';

const view = (page) =>
  page.evaluate(() => {
    const { k, x, y } = window.dashboard.main.transform;
    return { k, x, y };
  });

/** Zooms far in, away from the graph, without an animation. */
const zoomIn = (page) =>
  page.evaluate(() => {
    const { svg, zoom } = window.dashboard.main;
    svg.interrupt().call(zoom.transform, window.d3.zoomIdentity.translate(900, 900).scale(5));
  });

/** Loads a dashboard that is past its first layout changes, where the view always goes to the whole graph. */
async function load(page) {
  await loadDashboard(page, baselineData());
  await page.evaluate(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    for (let i = 0; i < 4; i++) {
      window.dashboard.onMainDisplayChange();
      await frame();
      await frame();
    }
  });
  await settled(page);
}

const background = () =>
  document.querySelector('#graph').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
const node = () => window.dashboard.zoomToNodeById('leaf-a1');
const zoomButton = () => window.dashboard.zoomManager.zoomOut();
const pan = () => {
  window.dashboard.panToBounds({ x: 0, y: 0, width: 1, height: 1 });
};

async function expectSameView(page, expected) {
  await settled(page);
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
      await settled(page);
      const expected = await view(page);

      await page.evaluate(() => window.dashboard.deselectAll());
      await zoomIn(page);
      await page.evaluate(start);
      await page.evaluate((ms) => new Promise((resolve) => setTimeout(resolve, ms)), delay);
      await page.evaluate(() => window.dashboard.onMainDisplayChange());
      await expectSameView(page, expected);
    });
  }
}

test('a double-click right after setData() brings the whole graph into view', async ({ page }) => {
  await load(page);
  await zoomIn(page);
  await page.evaluate(background);
  await settled(page);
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
  await settled(page);
  const expected = await view(page);

  await zoomIn(page);
  await page.evaluate(background);
  await page.evaluate(async (input) => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await window.dashboard.setData(input);
  }, baselineData());
  await expectSameView(page, expected);
});

test('data of another size during an animation brings the whole graph into view', async ({
  page,
}) => {
  await load(page);
  await page.evaluate(node);
  const input = baselineData();
  input.nodes[0].children.length = 1;
  await page.evaluate((d) => window.dashboard.setData(d), input);
  await settled(page);
  const [now, fit] = await page.evaluate(() => {
    const { transform, fitTransform } = window.dashboard.main;
    return [transform, fitTransform].map(({ k, x, y }) => ({ k, x, y }));
  });
  expect(now.k).toBeCloseTo(fit.k, 3);
  expect(now.x).toBeCloseTo(fit.x, 0);
  expect(now.y).toBeCloseTo(fit.y, 0);
});

test('without an animation, a layout change keeps the zoom level and centres the graph', async ({
  page,
}) => {
  await load(page);
  // Also after an animation that ended and one that was stopped
  await page.evaluate(background);
  await settled(page);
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
