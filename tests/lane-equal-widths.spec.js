// @ts-check
import { test, expect } from '@playwright/test';
import { baselineData, loadDashboard } from './helpers/api-hooks.js';
import { openDemo, settled } from './helpers/canvas.js';

const node = (id, label = id, rest = {}) => ({ id, label, type: 'Node', ...rest });
const box = (type, id, children, rest = {}) => ({ id, label: id, type, children, ...rest });
const LONG = 'a much longer label than all the others';

const data = (nodes, settings = {}) => ({ ...baselineData(settings), nodes: [nodes] });

const nested = (rest = {}) =>
  box('Lane', 'root', [
    node('short'),
    box('Lane', 'inner', [
      node('x'),
      box('Lane', 'deep', [node('wide', LONG), node('deepest')], rest.deep),
    ]),
    node('last'),
  ]);

const mixed = (collapsed = false) =>
  box('Lane', 'root', [
    node('wide', `${LONG}, and then some more words to make it the widest`),
    box('Columns', 'columns', [node('c1'), node('c2')], { collapsed }),
    box('Adapter', 'adapter', [], { collapsed }),
    box('Foundation', 'foundation', [], { collapsed }),
    box('Mart', 'mart', [], { collapsed }),
    box('Group', 'group', [node('g1'), node('g2', 'g2', { x: 40, y: 60 })], { collapsed }),
  ]);

async function load(page, dashboardData) {
  await loadDashboard(page, dashboardData);
  await settled(page);
}

/** The width of every node that can be seen, by id. */
function widths(page) {
  return page.evaluate(() => {
    const out = {};
    const visit = (n) => {
      out[n.id] = Math.round(n.data.width * 10) / 10;
      if (!n.collapsed) (n.childNodes || []).forEach(visit);
    };
    visit(/** @type {any} */ (window).dashboard.main.root);
    return out;
  });
}

/** The nodes that do not fill the lane they are in, as drawn. */
function notFilling(page, name = 'dashboard') {
  return page.evaluate((key) => {
    const out = [];
    let checked = 0;
    const drawn = (n) =>
      Number(
        n.element
          .node()
          .querySelector(n.isContainer ? ':scope > g.zone-container > rect' : ':scope > rect.shape')
          .getAttribute('width'),
      );
    const visit = (n) => {
      if (n.collapsed || !n.childNodes) return;
      if (n.data.type.toLowerCase() === 'lane') {
        const { left, right } = n.zoneManager.marginZone.getMargins();
        const room = drawn(n) - left - right;
        for (const child of n.childNodes) {
          if (!child.visible || child.data.type.toLowerCase() === 'circle') continue;
          if (child.data.layout?.layoutMode === 'fixed-size') continue;
          checked += 1;
          if (Math.abs(drawn(child) - room) > 0.5 || Math.abs(child.data.width - room) > 0.5) {
            out.push(`${child.id}: ${drawn(child)} (${child.data.width}) in ${room} of ${n.id}`);
          }
        }
      }
      n.childNodes.forEach(visit);
    };
    visit(/** @type {any} */ (window)[key].main.root);
    return checked ? out : ['no lane found'];
  }, name);
}

/** How far the middle of what a container holds is from the middle of the container. */
function offCentre(page, id) {
  return page.evaluate((nodeId) => {
    const n = /** @type {any} */ (window).dashboard.main.root.getNode(nodeId);
    const frame = n.element.node().querySelector(':scope > g.zone-container > rect');
    const middle = (r) => (r.left + r.right) / 2;
    const parts = n.childNodes.map((c) =>
      c.element.node().querySelector(':scope > rect').getBoundingClientRect(),
    );
    const left = Math.min(...parts.map((r) => r.left));
    const right = Math.max(...parts.map((r) => r.right));
    return Math.abs(middle(frame.getBoundingClientRect()) - middle({ left, right }));
  }, id);
}

const fold = async (page, id, collapsed = true) => {
  await page.evaluate(
    ([nodeId, value]) => {
      /** @type {any} */ (window).dashboard.main.root.getNode(nodeId).collapsed = value;
    },
    [id, collapsed],
  );
  await settled(page);
};

test.describe('Equal widths in a lane', () => {
  test('rectangles with different labels fill the lane', async ({ page }) => {
    await load(
      page,
      data(
        box('Lane', 'root', [
          node('a'),
          node('wide', LONG),
          node('own', 'own', { width: 200 }),
          node('auto', 'auto', { layout: { layoutMode: 'auto-size' } }),
        ]),
      ),
    );
    expect(await notFilling(page)).toEqual([]);
    const { a, wide, own, auto } = await widths(page);
    expect(wide).toBeGreaterThan(200);
    expect([a, own, auto]).toEqual([wide, wide, wide]);
  });

  test('nodes also fill a lane that is wider because of its title', async ({ page }) => {
    await load(page, data(box('Lane', 'root', [node('a')], { label: `${LONG} ${LONG}` })));
    expect(await notFilling(page)).toEqual([]);
  });

  test('nested lanes and the nodes in them fill the lane around them', async ({ page }) => {
    await load(page, data(nested()));
    expect(await notFilling(page)).toEqual([]);
    const all = await widths(page);
    expect(all.short).toBe(all.inner);
    expect(all.x).toBe(all.deep);
    expect(all.deepest).toBe(all.wide);
  });

  for (const collapsed of [false, true]) {
    test(`frames of ${collapsed ? 'folded' : 'open'} containers fill the lane`, async ({
      page,
    }) => {
      await load(page, data(mixed(collapsed)));
      expect(await notFilling(page)).toEqual([]);
      if (collapsed) {
        for (const id of ['columns', 'adapter', 'foundation', 'mart', 'group']) {
          await fold(page, id, false);
        }
        expect(await notFilling(page)).toEqual([]);
      }
      const on = await widths(page);
      for (const id of ['columns', 'adapter', 'foundation', 'mart']) {
        expect(await offCentre(page, id), id).toBeLessThan(1);
      }

      await load(page, data(mixed(), { equalLaneWidths: false }));
      const off = await widths(page);
      expect(on.wide).toBe(off.wide);
      expect(on.adapter).toBeGreaterThan(off.adapter);
      const contents = Object.keys(off).filter(
        (id) => !['root', 'wide', 'columns', 'adapter', 'foundation', 'mart', 'group'].includes(id),
      );
      expect(contents.length).toBeGreaterThan(8);
      for (const id of contents) expect(on[id], id).toBe(off[id]);
    });
  }

  test('circles and fixed-size nodes keep their size', async ({ page }) => {
    await load(
      page,
      data(
        box('Lane', 'root', [
          node('wide', LONG),
          { id: 'circle', label: 'c', type: 'Circle' },
          node('fixed', 'f', { layout: { layoutMode: 'fixed-size', width: 90 } }),
        ]),
      ),
    );
    const all = await widths(page);
    expect(all.circle).toBe(60);
    expect(all.fixed).toBe(90);
  });

  test('folding gives the same widths as loading a folded container', async ({ page }) => {
    await load(page, data(nested()));
    const open = await widths(page);
    await fold(page, 'deep');
    expect(await notFilling(page)).toEqual([]);
    const folded = await widths(page);
    expect(folded.short).toBeLessThan(open.short);
    await fold(page, 'deep', false);
    expect(await notFilling(page)).toEqual([]);
    expect(await widths(page)).toEqual(open);

    await load(page, data(nested({ deep: { collapsed: true } })));
    expect(await widths(page)).toEqual(folded);
    await fold(page, 'deep', false);
    expect(await notFilling(page)).toEqual([]);
    expect(await widths(page)).toEqual(open);
  });

  test('folding the outer lane and opening it again keeps the widths', async ({ page }) => {
    await load(page, data(mixed()));
    const open = await widths(page);
    await fold(page, 'root');
    await fold(page, 'root', false);
    expect(await notFilling(page)).toEqual([]);
    expect(await widths(page)).toEqual(open);
  });

  test('removing and adding the widest node changes the other widths', async ({ page }) => {
    await load(page, data(nested()));
    const before = await widths(page);
    await page.evaluate(() => /** @type {any} */ (window).dashboard.removeNode('wide'));
    await settled(page);
    expect(await notFilling(page)).toEqual([]);
    expect((await widths(page)).short).toBeLessThan(before.short);

    await page.evaluate(
      (label) =>
        /** @type {any} */ (window).dashboard.addNode('deep', { id: 'wide', label, type: 'Node' }),
      LONG,
    );
    await settled(page);
    expect(await notFilling(page)).toEqual([]);
    expect(await widths(page)).toEqual(before);
  });

  test('nodes added in a batch join the stack, and the widths follow', async ({ page }) => {
    await load(page, data(nested()));
    await page.evaluate((label) => {
      const { dashboard } = /** @type {any} */ (window);
      return dashboard.batch(async () => {
        await dashboard.addNode('deep', { id: 'new1', label: `${label} ${label}`, type: 'Node' });
        await dashboard.addNode('deep', { id: 'new2', label: 'new2', type: 'Node' });
      });
    }, LONG);
    await settled(page);
    expect(await notFilling(page)).toEqual([]);
    const tops = await page.evaluate(() =>
      /** @type {any} */ (window).dashboard.main.root.getNode('deep').childNodes.map((n) => n.y),
    );
    expect(tops).toEqual([-45, -15, 15, 45]);
  });

  test('the widths follow a new label', async ({ page }) => {
    await load(page, data(box('Lane', 'root', [node('a'), node('b')])));
    const relabel = (label) =>
      page.evaluate((text) => {
        const { root } = /** @type {any} */ (window).dashboard.main;
        root.getNode('a').redrawText(text);
        root.updateChildren();
      }, label);
    const before = await widths(page);
    await relabel(LONG);
    expect(await notFilling(page)).toEqual([]);
    expect((await widths(page)).b).toBeGreaterThan(before.b);
    await relabel('a');
    expect(await widths(page)).toEqual(before);
  });

  test('a lane can be left out', async ({ page }) => {
    await load(page, data(nested({ deep: { layout: { equalWidths: false } } })));
    const all = await widths(page);
    expect(all.x).toBe(all.deep);
    expect(all.deepest).toBe(150);
  });

  test('the setting turns it off, and a lane can turn it on again', async ({ page }) => {
    await load(page, data(nested(), { equalLaneWidths: false }));
    const all = await widths(page);
    expect([all.short, all.x, all.deepest, all.last]).toEqual([150, 150, 150, 150]);

    const on = { deep: { layout: { equalWidths: true } } };
    await load(page, data(nested(on), { equalLaneWidths: false }));
    const some = await widths(page);
    expect([some.short, some.x]).toEqual([150, 150]);
    expect(some.deepest).toBe(some.wide);
  });

  test('status signs stay at the sides of a wider node', async ({ page }) => {
    const signs = {
      preValidationState: { state: 'error' },
      postValidationState: { state: 'error' },
    };
    await load(page, data(box('Lane', 'root', [node('a', 'a', signs), node('wide', LONG)])));
    const gap = await page.evaluate(() => {
      const el = /** @type {any} */ (window).dashboard.main.root.getNode('a').element.node();
      const shape = el.querySelector(':scope > rect.shape').getBoundingClientRect();
      const all = [...el.querySelectorAll('.validation-indicators *')]
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.width > 0);
      return [
        Math.abs(Math.min(...all.map((r) => r.left)) - shape.left),
        Math.abs(Math.max(...all.map((r) => r.right)) - shape.right),
      ];
    });
    expect(Math.max(...gap)).toBeLessThan(12);
  });

  test('pre-rendered data draws and folds like its source', async ({ page }) => {
    const source = data(nested());
    await load(page, source);
    const open = await widths(page);
    await fold(page, 'deep');
    const folded = await widths(page);

    const made = await page.evaluate(
      (d) => /** @type {any} */ (window).flowDashboard.generatePrerenderData(d),
      source,
    );
    const warnings = [];
    page.on('console', (m) => m.type() === 'warning' && warnings.push(m.text()));
    await load(page, { ...made, settings: { ...made.settings, usePrerender: true } });
    expect(warnings.filter((w) => w.includes('stale'))).toEqual([]);
    expect(await notFilling(page)).toEqual([]);
    expect(await widths(page)).toEqual(open);
    await fold(page, 'deep');
    expect(await notFilling(page)).toEqual([]);
    expect(await widths(page)).toEqual(folded);
  });

  for (const path of [
    '/04_laneNodes/01_simple-tests/01_default-mode/default-mode.html',
    '/04_laneNodes/02_nested-tests/07_nested-lanes/nested-lanes.html',
    '/04_laneNodes/02_nested-tests/09_deep-nesting/deep-nesting.html',
  ]) {
    test(`every lane in ${path.split('/').pop()} is filled`, async ({ page }) => {
      await openDemo(page, path);
      expect(await notFilling(page, 'flowdash')).toEqual([]);
    });
  }
});
