import { test, expect } from '@playwright/test';
import { settled } from './helpers/canvas.js';
import { loadDashboard } from './helpers/api-hooks.js';

/**
 * After the first drawing, a dashboard with pre-rendered data behaves as one
 * without it. In dwh-5, lane 3 holds adapters 4 and 5, among others.
 */
const FILE = '/dashboard/data/dwh-5.prerender.json';
const LANE = '3';
const COLLAPSING = '4';
const NEIGHBOUR = '5';

const SETTINGS = {
  toggleCollapseOnStatusChange: false,
  cascadeOnStatusChange: false,
  minimap: { enabled: false, mode: 'hidden' },
};

function withoutPrerender(value) {
  return JSON.parse(JSON.stringify(value, (key, v) => (key === 'prerender' ? undefined : v)));
}

/** Position and size of every node, and which nodes still hold pre-rendered data. */
function readLayout(page) {
  return page.evaluate(() => {
    const boxes = {};
    const prerendered = [];
    const visit = (node) => {
      const { x, y, data } = node;
      boxes[node.id] = [x, y, data.width, data.height].map((n) => Math.round(n * 10) / 10);
      if (node.hasPrerenderData || data.prerender) prerendered.push(node.id);
      (node.childNodes || []).forEach(visit);
    };
    visit(window.dashboard.main.root);
    return { boxes, prerendered };
  });
}

async function collapse(page, id) {
  await page.evaluate((nodeId) => {
    const find = (node) =>
      String(node.id) === nodeId
        ? node
        : (node.childNodes || []).reduce((found, child) => found || find(child), null);
    find(window.dashboard.main.root).collapsed = true;
  }, id);
  await settled(page);
}

async function layoutsAroundCollapse(page) {
  await settled(page);
  const before = await readLayout(page);
  await collapse(page, COLLAPSING);
  return { before, after: await readLayout(page) };
}

function expectNeighboursToMove({ before, after }) {
  const y = 1;
  const height = 3;
  expect(before.prerendered).toEqual([]);
  expect(after.boxes[LANE][height]).toBeLessThan(before.boxes[LANE][height] - 50);
  expect(after.boxes[NEIGHBOUR][y]).toBeLessThan(before.boxes[NEIGHBOUR][y] - 20);
}

test.describe('Layout with pre-rendered data', () => {
  let data;
  let warnings;

  test.beforeEach(async ({ page, request }) => {
    data = await (await request.get(FILE)).json();
    Object.assign(data.settings, SETTINGS);
    warnings = [];
    page.on('console', (message) => {
      if (message.text().includes('prerender data is stale')) warnings.push(message.text());
    });
  });

  const outdate = (d) => (d.settings.prerenderMetadata.fingerprint = '00000000');

  test('accepted data draws the pre-rendered layout, and a collapse moves the neighbours', async ({
    page,
  }) => {
    const baked = data.nodes[0].prerender;
    await loadDashboard(page, data);
    const layouts = await layoutsAroundCollapse(page);
    expect(warnings).toEqual([]);
    expect(layouts.before.boxes[data.nodes[0].id].slice(2)).toEqual([baked.width, baked.height]);
    expectNeighboursToMove(layouts);
  });

  for (const [name, change, warned] of [
    ['outdated', outdate, 1],
    ['switched-off', (d) => (d.settings.usePrerender = false), 0],
  ]) {
    test(`${name} data gives the layout of data without pre-render`, async ({ page }) => {
      await loadDashboard(page, withoutPrerender(data));
      const expected = await layoutsAroundCollapse(page);

      change(data);
      await loadDashboard(page, data);
      const actual = await layoutsAroundCollapse(page);

      expect(warnings).toHaveLength(warned);
      expect(actual).toEqual(expected);
      expectNeighboursToMove(actual);
    });
  }

  for (const [name, change] of [
    ['accepted', () => {}],
    ['outdated', outdate],
  ]) {
    test(`a collapse moves the neighbours after setData with ${name} data`, async ({ page }) => {
      await loadDashboard(page, withoutPrerender(data));
      change(data);
      await page.evaluate((d) => window.dashboard.setData(d), data);
      expect(warnings).toHaveLength(name === 'outdated' ? 1 : 0);
      expectNeighboursToMove(await layoutsAroundCollapse(page));
    });
  }
});
