import { test, expect } from '@playwright/test';
import { settled } from './helpers/canvas.js';
import { baselineData, loadDashboard } from './helpers/api-hooks.js';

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

  test('an older file that writes out part of a default is accepted by a new dashboard and by setData', async ({
    page,
  }) => {
    data.settings.nodeSpacing = { horizontal: 20 };
    data.settings.equalLaneWidths = false; // an older file has the widths of before that setting
    data.settings.prerenderMetadata.fingerprint = '43acf37b'; // as the older generator made it
    await loadDashboard(page, data);
    await page.evaluate((d) => window.dashboard.setData(d), data);
    expect(warnings).toEqual([]);
  });

  test('an older file is accepted by createAndInitDashboard with settings as its third argument', async ({
    page,
  }) => {
    data.settings.nodeSpacing = { horizontal: 20 };
    data.settings.equalLaneWidths = false; // an older file has the widths of before that setting
    data.settings.prerenderMetadata.fingerprint = '43acf37b'; // as the older generator made it
    data.settings.showCenterMark = false;
    const baked = data.nodes[0].prerender;
    await loadDashboard(page, baselineData());
    const settings = await page.evaluate(async (d) => {
      const third = { showCenterMark: true };
      window.dashboard = window.flowDashboard.createAndInitDashboard(d, '#graph', third);
      await window.dashboard.afterRender();
      return window.dashboard.data.settings;
    }, data);
    await settled(page);
    expect(warnings).toEqual([]);
    const { boxes } = await readLayout(page);
    expect(boxes[data.nodes[0].id].slice(2)).toEqual([baked.width, baked.height]);
    // The third argument goes before the data, and the defaults fill in the rest.
    expect(settings.showCenterMark).toBe(true);
    expect(settings.nodeSpacing).toEqual({ horizontal: 20, vertical: 10 });
  });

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

test.describe('Newly generated pre-rendered data', () => {
  const source = () => ({
    ...baselineData({ nodeSpacing: { vertical: 5, horizontal: 40 } }),
    nodes: [
      {
        id: 'root',
        label: 'Root',
        type: 'Lane',
        children: [
          { id: 'sized', label: 'Sized', type: 'Node', width: 300, height: 80 },
          { id: 'round', label: 'Round', type: 'Circle', width: 90, height: 90 },
          { id: 'plain', label: 'Plain', type: 'Node' },
        ],
      },
    ],
  });

  const generate = (page, data) =>
    page.evaluate((d) => window.flowDashboard.generatePrerenderData(d), data);

  async function layoutOf(page, data) {
    await loadDashboard(page, data);
    await settled(page);
    return readLayout(page);
  }

  const switchOff = (data) => ({ ...data, settings: { ...data.settings, usePrerender: false } });

  test('is accepted, and gives the layout of its source when switched off or generated again', async ({
    page,
  }) => {
    const warnings = [];
    page.on('console', (message) => {
      if (message.text().includes('prerender data is stale')) warnings.push(message.text());
    });

    const expected = await layoutOf(page, source());
    expect(expected.boxes.sized.slice(2)).toEqual([300, 80]);
    expect(expected.boxes.round.slice(2)).toEqual([90, 90]);

    const once = await generate(page, source());
    const twice = await generate(page, once);

    const accepted = await layoutOf(page, once);
    expect(warnings).toEqual([]);
    for (const id of ['sized', 'round', 'plain']) {
      expect(accepted.boxes[id].slice(2)).toEqual(expected.boxes[id].slice(2));
    }
    expect(await layoutOf(page, switchOff(once))).toEqual(expected);
    expect(await layoutOf(page, switchOff(twice))).toEqual(expected);
  });

  test('holds only the sizes of its source, also for repeated and missing ids', async ({
    page,
  }) => {
    const circle = (size, id) => ({ id, label: 'C', type: 'Circle', width: size, height: size });
    const lane = (id, child) => ({ id, label: id, type: 'Lane', children: [child] });
    const data = {
      ...baselineData(),
      nodes: [
        {
          id: 'root',
          label: 'Root',
          type: 'Columns',
          children: [
            lane('one', circle(90, 'a')),
            lane('two', circle(40, 'a')),
            lane('three', circle(120)),
            lane('four', { id: 'plain', label: 'Plain', type: 'Node' }),
          ],
        },
      ],
    };
    await loadDashboard(page, baselineData());

    const { first, second, unchanged } = await page.evaluate(async (d) => {
      const before = JSON.stringify(d);
      const first = await window.flowDashboard.generatePrerenderData(d);
      const second = await window.flowDashboard.generatePrerenderData(d);
      return { first, second, unchanged: JSON.stringify(d) === before };
    }, data);

    expect(unchanged).toBe(true);
    const sizes = ({ nodes: [root] }) =>
      [root, ...root.children, ...root.children.map((l) => l.children[0])].map((node) => [
        node.width,
        node.height,
      ]);
    const none = [undefined, undefined];
    const expected = [none, none, none, none, none, [90, 90], [40, 40], [120, 120], none];
    expect(sizes(first)).toEqual(expected);
    expect(sizes(second)).toEqual(expected);
  });
});
