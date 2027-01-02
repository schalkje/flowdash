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

/** The edges that change when they are drawn again. */
function staleEdges(page) {
  return page.evaluate(() => {
    const edges = new Set();
    const visit = (n) => {
      (n.childEdges || []).forEach((e) => edges.add(e));
      (n.childNodes || []).forEach(visit);
    };
    visit(/** @type {any} */ (window).dashboard.main.root);
    if (edges.size === 0) return ['no edge found'];
    const path = (e) => e.element.select('path').attr('d');
    return [...edges].flatMap((e) => {
      const before = path(e);
      e.update();
      return path(e) === before ? [] : [`${before} -> ${path(e)}`];
    });
  });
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
      for (const id of ['columns', 'adapter', 'foundation', 'mart', 'group']) {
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

  test('the frame of a container that is folded later fills the lane', async ({ page }) => {
    await load(page, data(mixed()));
    const open = await widths(page);
    for (const id of ['columns', 'adapter', 'foundation', 'mart', 'group']) await fold(page, id);
    expect(await notFilling(page)).toEqual([]);
    for (const id of ['columns', 'adapter', 'foundation', 'mart', 'group']) {
      await fold(page, id, false);
      expect(await offCentre(page, id), id).toBeLessThan(1);
    }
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

  test('a label that changes in the data keeps the nodes equally wide', async ({ page }) => {
    await load(page, data(box('Lane', 'root', [node('a', 2024), node('b'), node('wide', LONG)])));
    expect(await notFilling(page)).toEqual([]);
    const change = (label) =>
      page.evaluate((text) => {
        const { root } = /** @type {any} */ (window).dashboard.main;
        root.getNode('b').data.label = text;
        root.getNode('b').update();
        root.update();
        return root.getNode('b').label.text();
      }, label);
    await change('c');
    expect(await notFilling(page)).toEqual([]);
    expect(await change(`${LONG} ${LONG}`)).toBe(`${LONG} ${LONG}`);
    expect(await notFilling(page)).toEqual([]);
  });

  test('relayout() brings the containers around a changed label in line', async ({ page }) => {
    const source = data(
      box('Columns', 'root', [
        box('Lane', 'outer', [node('a'), box('Lane', 'in', [node('x'), node('y')])]),
        box('Lane', 'other', [node('z')]),
      ]),
    );
    await load(page, { ...source, edges: [{ source: 'x', target: 'z' }] });
    const before = await widths(page);
    const relabel = (label) =>
      page.evaluate(async (text) => {
        const { dashboard } = /** @type {any} */ (window);
        dashboard.main.root.getNode('x').redrawText(text);
        await dashboard.relayout('x');
      }, label);
    await relabel(`${LONG} ${LONG}`);
    expect(await notFilling(page)).toEqual([]);
    expect((await widths(page)).a).toBeGreaterThan(before.a + 100);
    expect(await staleEdges(page)).toEqual([]);
    await relabel('x');
    expect(await widths(page)).toEqual(before);
  });

  test('relayout() of a container follows its own title', async ({ page }) => {
    const title = `${LONG} ${LONG}`.slice(0, 46);
    for (const collapsed of [false, true]) {
      await load(
        page,
        data(
          box('Lane', 'root', [
            node('a'),
            box('Lane', 'l', [node('x')], { collapsed }),
            box('Adapter', 'ad', [], { collapsed }),
            box('Foundation', 'f', [], { collapsed }),
            box('Mart', 'm', [], { collapsed }),
            box('Columns', 'c', [node('y')], { collapsed }),
            box('Group', 'g', [node('z')], { collapsed }),
          ]),
        ),
      );
      const before = await widths(page);
      for (const id of ['l', 'ad', 'f', 'm', 'c', 'g']) {
        const change = (label) =>
          page.evaluate(
            async ([nodeId, text]) => {
              const { dashboard } = /** @type {any} */ (window);
              const n = dashboard.main.root.getNode(nodeId);
              n.data.label = text;
              await dashboard.relayout(nodeId);
              const { headerZone } = n.zoneManager;
              return headerZone.textElement.node().textContent;
            },
            [id, label],
          );
        expect(await change(title), id).toBe(title);
        expect(await notFilling(page)).toEqual([]);
        expect((await widths(page)).a, id).toBeGreaterThan(before.a);
        expect(await change(id)).toBe(id);
        expect(await widths(page), id).toEqual(before);
      }
    }
  });

  test('relayout() changes nothing when nothing changed, and goes back with a title', async ({
    page,
  }) => {
    const titles = ['Customer data warehouse of the north', 'l', 'CUSTOMER DWH', 'illicit little'];
    for (const useRootRatio of [false, true]) {
      for (const collapsed of [false, true]) {
        for (const label of titles) {
          const layout = { minimumSize: { width: 0, height: 0, useRootRatio } };
          const inner = box('Lane', 'l', [node('x')], { label, collapsed, layout });
          await load(page, data(box('Lane', 'root', [inner, node('y')])));
          const relayout = (text) =>
            page.evaluate(async (t) => {
              const { dashboard } = /** @type {any} */ (window);
              const { root } = dashboard.main;
              const l = root.getNode('l');
              if (t) l.data.label = t;
              if (t !== null) await dashboard.relayout('l');
              return [root, l, root.getNode('y')].map((n) => [n.data.width, n.data.height]);
            }, text);
          const about = `${label} ${useRootRatio} ${collapsed}`;
          const before = await relayout(null);
          expect(await relayout(''), about).toEqual(before);
          await relayout('a title that is a lot longer than it was');
          expect(await relayout(label), about).toEqual(before);
        }
      }
    }
  });

  test('a folded container fits in its lane when its title has wide letters', async ({ page }) => {
    const small = { layout: { layoutMode: 'auto-size', minimumWidth: 20 } };
    for (const label of ['顧客データウェアハウス管理基盤', 'CUSTOMER DATA WAREHOUSE MMM']) {
      const inner = box('Lane', 'l', [node('x', 'x', small)], { label });
      await load(page, data(box('Lane', 'root', [inner, node('a', 'a', small)])));
      await fold(page, 'l');
      expect(await notFilling(page), label).toEqual([]);
      const now = await widths(page);
      expect(now.a, label).toBe(now.l);
    }
  });

  test('a title can be a number', async ({ page }) => {
    const inner = box('Lane', 'l', [node('x')], { label: 2024 });
    await load(page, data(box('Lane', 'root', [node('a'), inner])));
    for (const width of Object.values(await widths(page))) expect(width).toBeGreaterThan(100);
    expect(await notFilling(page)).toEqual([]);
  });

  test('relayout() moves what is at the sides of a changed rectangle', async ({ page }) => {
    const wrong = { preValidationState: { state: 'error' } };
    const root = box('Lane', 'root', [node('a', 'a', wrong), node('b', 'b', wrong)]);
    await load(page, data(root, { showConnectionPoints: true }));
    const sides = (id) =>
      page.evaluate((i) => {
        const e = /** @type {any} */ (window).dashboard.main.root.getNode(i).element.node();
        const left = (q) => e.querySelector(q)?.getBoundingClientRect().left;
        return ['.connection-point.side-left', '[class*="validation"]'].map((q) =>
          Math.round(left(q) - left('rect.shape')),
        );
      }, id);
    expect(await sides('a')).toEqual(await sides('b'));
    await page.evaluate(async (label) => {
      const { dashboard } = /** @type {any} */ (window);
      dashboard.main.root.getNode('a').redrawText(label);
      await dashboard.relayout('a');
    }, LONG);
    const moved = await sides('a');
    expect(moved.every(Number.isFinite)).toBe(true);
    expect(moved).toEqual(await sides('b'));
  });

  test('a change in a folded container is there after unfolding', async ({ page }) => {
    const wide = `${LONG} ${LONG}`;
    const modes = [{}, { layout: { layoutMode: 'auto-size', minimumWidth: 20 } }];
    for (const mode of modes) {
      const source = (label, extra = []) =>
        data(
          box('Lane', 'root', [box('Lane', 'l', [node('x', label, mode), ...extra]), node('a')]),
        );
      const added = [node('n', 'n'), box('Lane', 'k', [node('kx', wide)])];
      await load(page, source(wide, added));
      const expected = await widths(page);

      // Folded itself, or in a folded container
      for (const folded of ['l', 'root']) {
        await load(page, source('x'));
        await fold(page, folded);
        const before = await page.evaluate(() => document.querySelectorAll('#graph rect').length);
        await page.evaluate(async ([text, nodes]) => {
          const { dashboard } = /** @type {any} */ (window);
          dashboard.main.root.getNode('x').redrawText(text);
          await dashboard.relayout('x');
          for (const n of nodes) await dashboard.addNode('l', n);
        }, /** @type {[string, any[]]} */ ([wide, added]));
        await settled(page);
        const now = await page.evaluate(() => document.querySelectorAll('#graph rect').length);
        expect(now, folded).toBe(before); // nothing is drawn on top of it
        await fold(page, folded, false);
        expect(await widths(page), folded).toEqual(expected);
        expect(await notFilling(page)).toEqual([]);
      }
    }
  });

  test('a node in a container that was empty or not drawn yet is there after unfolding', async ({
    page,
  }) => {
    const drawn = () =>
      page.evaluate(() => {
        const c = /** @type {any} */ (window).dashboard.main.root.getNode('c');
        return c.childNodes.map((n) => [
          n.id,
          Boolean(n.element?.node()?.isConnected),
          Math.round(n.y),
        ]);
      });
    const add = (parent, child) =>
      page.evaluate(
        ([p, n]) => /** @type {any} */ (window).dashboard.addNode(p, n),
        /** @type {[string, any]} */ ([parent, child]),
      );
    const lane = (children) => data(box('Lane', 'root', [box('Lane', 'p', children), node('a')]));
    const load3 = async () => {
      await load(page, lane([box('Lane', 'c', [node('x'), node('y'), node('z')])]));
      return drawn();
    };
    const expected = await load3();

    // Empty, and folded away
    await load(page, lane([box('Lane', 'c', [])]));
    await fold(page, 'p');
    for (const id of ['x', 'y', 'z']) await add('c', node(id));
    await fold(page, 'p', false);
    expect(await drawn()).toEqual(expected);

    // Added itself while it could not be drawn
    await load(page, lane([node('b')]));
    await fold(page, 'p');
    await add('p', box('Lane', 'c', [node('x')]));
    for (const id of ['y', 'z']) await add('c', node(id));
    await fold(page, 'p', false);
    expect(await drawn()).toEqual(expected);

    // Empty at first, filled, folded away and filled further
    await load(page, lane([box('Lane', 'c', [])]));
    for (const id of ['x', 'y']) await add('c', node(id));
    await fold(page, 'p');
    await fold(page, 'p', false);
    await add('c', node('z'));
    await settled(page);
    expect(await drawn()).toEqual(expected);
  });

  test('redrawText() with only a width works for a node that is not drawn', async ({ page }) => {
    await load(page, data(box('Lane', 'root', [box('Lane', 'l', [node('x')]), node('a')])));
    await fold(page, 'l');
    await page.evaluate(() =>
      /** @type {any} */ (window).dashboard.main.root.getNode('x').redrawText(undefined, 300),
    );
    await fold(page, 'l', false);
    expect((await widths(page)).x).toBe(300);
  });

  test('a removed node stays away after folding around it', async ({ page }) => {
    await load(
      page,
      data(box('Lane', 'root', [box('Lane', 'l', [node('x'), node('wide', LONG)]), node('a')])),
    );
    await page.evaluate(() => /** @type {any} */ (window).dashboard.removeNode('wide'));
    await settled(page);
    const expected = await widths(page);
    await fold(page, 'root');
    await fold(page, 'root', false);
    expect(await widths(page)).toEqual(expected);
  });

  test('relayout() of a folded container outside a lane follows its title', async ({ page }) => {
    const title = 'A title that is a lot longer';
    for (const type of ['Lane', 'Columns', 'Group', 'Adapter', 'Foundation', 'Mart']) {
      const children = ['Lane', 'Columns', 'Group'].includes(type) ? [node('x')] : [];
      const source = (label) =>
        data(box('Columns', 'root', [box(type, 'c', children, { label, collapsed: true })]));
      const relayout = (label) =>
        page.evaluate(async (text) => {
          const { dashboard } = /** @type {any} */ (window);
          const c = dashboard.main.root.getNode('c');
          c.data.label = text;
          await dashboard.relayout('c');
          return [c.data.width, c.data.height];
        }, label);
      await load(page, source(title));
      const { c: long } = await widths(page);
      await load(page, source('c'));
      const { c: short } = await widths(page);
      expect((await relayout(title))[0], type).toBeCloseTo(long, 0);
      expect((await relayout('c'))[0], type).toBeCloseTo(short, 0);

      // Unfolded, a title with wide letters is not cut off
      await fold(page, 'c', false);
      await relayout('W'.repeat(16));
      const shown = await page.evaluate(() => {
        const c = /** @type {any} */ (window).dashboard.main.root.getNode('c');
        return c.zoneManager.headerZone.textElement.node().textContent;
      });
      expect(shown, type).toBe('W'.repeat(16));
    }
  });

  test('changes right after loading pre-rendered data are laid out', async ({ page }) => {
    const source = data(box('Columns', 'root', [box('Lane', 'in', [node('a'), node('w', LONG)])]));
    await load(page, source);
    const made = await page.evaluate(
      (d) => /** @type {any} */ (window).flowDashboard.generatePrerenderData(d),
      source,
    );
    /** @type {[string, any[]][]} */
    const changes = [
      ['addNode', ['in', { id: 'new', label: `${LONG} ${LONG}`, type: 'Node' }]],
      ['removeNode', ['w']],
      ['redrawText', [`${LONG} ${LONG}`]],
      ['redrawText', [undefined, 500]],
    ];
    for (const [method, args] of changes) {
      const change = async (source_) => {
        await load(page, source);
        return page.evaluate(
          async ([d, name, values]) => {
            const w = /** @type {any} */ (window);
            w.dashboard.destroy();
            const dashboard = new w.flowDashboard.Dashboard(d);
            const loading = dashboard.initialize('#graph');
            const frame = w.requestAnimationFrame;
            // The pre-rendered data is cleared in the next frame: make that later
            w.requestAnimationFrame = (f) => w.setTimeout(f, 60);
            await loading;
            if (name === 'redrawText') {
              dashboard.main.root.getNode('a').redrawText(...values);
              await dashboard.relayout('a');
            } else {
              await dashboard[name](...values);
            }
            w.requestAnimationFrame = frame;
            await new Promise((r) => setTimeout(r, 400));
            return dashboard.main.root
              .getNode('in')
              .childNodes.map((n) => [n.id, Math.round(n.data.width), Math.round(n.y)]);
          },
          [source_, method, args],
        );
      };
      const expected = await change(source);
      expect(await change(JSON.parse(JSON.stringify(made))), method).toEqual(expected);
    }
  });

  test('a folded container stays folded when it gets a node', async ({ page }) => {
    for (const type of ['Group', 'Lane', 'Columns']) {
      await load(
        page,
        data(box('Lane', 'root', [node('a'), box(type, 'g', [node('g1')], { collapsed: true })])),
      );
      const size = () =>
        page.evaluate(() => {
          const { data: d } = /** @type {any} */ (window).dashboard.main.root.getNode('g');
          return [d.width, d.height];
        });
      const before = await size();
      await page.evaluate(() =>
        /** @type {any} */ (window).dashboard.addNode('g', { id: 'g2', label: 'g2', type: 'Node' }),
      );
      await settled(page);
      expect(await size(), type).toEqual(before);
      await fold(page, 'g', false);
      expect(await notFilling(page)).toEqual([]);
      expect(Object.keys(await widths(page))).toContain('g2');
    }
  });

  test('a title stays whole when pre-rendered data folds something', async ({ page }) => {
    const done = { state: 'Updated' };
    const small = { layout: { layoutMode: 'auto-size', minimumWidth: 20 } };
    const source = data(
      box('Columns', 'root', [
        box(
          'Lane',
          'lane',
          [node('n', 'n', { ...done, ...small }), box('Foundation', 'f', [], done)],
          { label: 'CUSTOMER DWH' },
        ),
      ]),
      { toggleCollapseOnStatusChange: true, cascadeOnStatusChange: true },
    );
    const made = await (async () => {
      await load(page, source);
      return page.evaluate(
        (d) => /** @type {any} */ (window).flowDashboard.generatePrerenderData(d),
        source,
      );
    })();
    await load(page, made);
    const title = () =>
      page.evaluate(() => {
        const n = /** @type {any} */ (window).dashboard.main.root.getNode('lane');
        return n.zoneManager.headerZone.textElement.node().textContent;
      });
    expect(await title()).toBe('CUSTOMER DWH');
    await fold(page, 'lane');
    await fold(page, 'lane', false);
    expect(await title()).toBe('CUSTOMER DWH');
  });

  test('a fixed-size node does not widen its lane with another label', async ({ page }) => {
    const fixed = node('fixed', 'f', { layout: { layoutMode: 'fixed-size', width: 90 } });
    await load(page, data(box('Lane', 'root', [fixed, node('b')])));
    const before = await widths(page);
    await page.evaluate(() => {
      const { root } = /** @type {any} */ (window).dashboard.main;
      root.getNode('fixed').redrawText('x', 400);
      root.updateChildren();
    });
    expect(await widths(page)).toEqual(before);
  });

  test('data that was drawn before gives the widths it needs now', async ({ page }) => {
    await load(page, data(box('Lane', 'root', [node('a'), node('wide', LONG)])));
    const redraw = (change) =>
      page.evaluate(async (what) => {
        const w = /** @type {any} */ (window);
        const d = w.dashboard.data;
        if (what === 'remove') d.nodes[0].children.pop();
        if (what === 'off') d.settings.equalLaneWidths = false;
        await w.dashboard.setData(d);
      }, change);
    await redraw('off');
    await settled(page);
    expect((await widths(page)).a).toBe(150);

    await load(page, data(box('Lane', 'root', [node('a'), node('wide', LONG)])));
    const made = await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      return w.flowDashboard.generatePrerenderData(w.dashboard.data);
    });
    expect(made.nodes[0].children[0].width).toBe(150);
    expect(JSON.stringify(made)).not.toContain('_laneWidth');
    await redraw('remove');
    await settled(page);
    expect(await widths(page)).toEqual({ root: 166, a: 150 });
  });

  test('edges follow the nodes that an added node moves', async ({ page }) => {
    const source = data(
      box('Columns', 'root', [
        box('Lane', 'l', [node('a')]),
        box('Lane', 'r', [node('x'), node('y'), node('z')]),
      ]),
    );
    await load(page, { ...source, edges: [{ source: 'a', target: 'x' }] });
    await page.evaluate(() =>
      /** @type {any} */ (window).dashboard.addNode('l', { id: 'n', label: 'n', type: 'Node' }),
    );
    await settled(page);
    expect(await staleEdges(page)).toEqual([]);
  });

  test('a node that moves to another container leaves the width of its lane', async ({ page }) => {
    await load(
      page,
      data(
        box('Lane', 'root', [
          box('Lane', 'from', [node('a', 'a', { parentId: 'to' }), node('wide', LONG)]),
          box('Columns', 'to', [node('b')]),
        ]),
      ),
    );
    const all = await widths(page);
    expect([all.a, all.b]).toEqual([150, 150]);
    expect(await notFilling(page)).toEqual([]);
    expect(await offCentre(page, 'to')).toBeLessThan(1);
  });

  test('connection points are at the sides of a wider node', async ({ page }) => {
    const root = box('Lane', 'root', [node('a'), node('wide', LONG)]);
    await load(page, data(root, { showConnectionPoints: true }));
    const points = await page.evaluate(() => {
      const a = /** @type {any} */ (window).dashboard.main.root.getNode('a');
      const at = (side) =>
        [...a.element.node().querySelectorAll(`.connection-point.side-${side}`)].map(
          (e) => Number(e.getAttribute(e.tagName === 'use' ? 'x' : 'cx')) / (a.data.width / 2),
        );
      return [...at('left').map((x) => -x), ...at('right')];
    });
    expect(points.length).toBeGreaterThan(1);
    for (const place of points) expect(place).toBeCloseTo(1, 2);
  });

  test('a size that is used for several nodes does not change', async ({ page }) => {
    await load(
      page,
      data(box('Lane', 'root', [node('a'), node('b'), box('Lane', 'l', []), node('wide', LONG)])),
    );
    const size = await page.evaluate(() => {
      const { root } = /** @type {any} */ (window).dashboard.main;
      const shared = { width: 170, height: 20 };
      ['a', 'b', 'l'].forEach((id) => root.getNode(id).resize(shared));
      return shared;
    });
    expect(size).toEqual({ width: 170, height: 20 });
  });

  test('pre-rendered data with a status that folds draws like its source', async ({ page }) => {
    const done = { state: 'Updated' };
    const source = data(
      box('Lane', 'root', [
        node('a', 'a', { state: 'Error' }),
        box('Lane', 'in', [
          box('Columns', 'cols', [node('c1', 'c1', done), node('c2', 'c2', done)]),
          node('b', 'b', { state: 'Error' }),
        ]),
      ]),
      { toggleCollapseOnStatusChange: true, cascadeOnStatusChange: true },
    );
    await load(page, source);
    const sizes = () =>
      page.evaluate(() =>
        ['root', 'a', 'in', 'cols', 'b'].map((id) => {
          const n = /** @type {any} */ (window).dashboard.main.root.getNode(id);
          return [id, n.collapsed, ...[n.data.width, n.data.height, n.y].map(Math.round)].join(' ');
        }),
      );
    const expected = await sizes();
    expect(expected[3]).toContain('true');
    const made = await page.evaluate(
      (d) => /** @type {any} */ (window).flowDashboard.generatePrerenderData(d),
      source,
    );
    const copy = JSON.parse(JSON.stringify(made));
    await load(page, made);
    expect(await sizes()).toEqual(expected);
    await page.evaluate((d) => /** @type {any} */ (window).dashboard.setData(d), copy);
    await settled(page);
    expect(await sizes()).toEqual(expected);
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

  test('the demo shows each option', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openDemo(page, '/04_laneNodes/02_nested-tests/10_equal-widths/equal-widths.html');
    const size = (id) =>
      page.evaluate((i) => {
        const n = /** @type {any} */ (window).flowdash?.main?.root?.getNode(i);
        return n ? Math.round(n.data.width) : NaN; // while it is being built
      }, id);
    const isFilled = async (id, other) => (await size(id)) === (await size(other));
    await expect.poll(() => isFilled('short', 'long')).toBe(true);
    expect(await notFilling(page, 'flowdash')).toEqual([]);
    const start = { short: await size('short'), inner: await size('inner') };

    await page.getByRole('button', { name: 'Longer label' }).click();
    await expect.poll(() => size('medium')).toBeGreaterThan(start.short);
    expect(await notFilling(page, 'flowdash')).toEqual([]);
    await page.getByRole('button', { name: 'Shorter label' }).click();
    await expect.poll(() => size('medium')).toBe(start.short);

    await page.getByRole('button', { name: 'Add a wide node' }).click();
    await expect.poll(() => size('source')).toBeGreaterThan(start.inner);
    expect(await notFilling(page, 'flowdash')).toEqual([]);
    await page.getByRole('button', { name: 'Remove the wide node' }).click();
    await expect.poll(() => size('source')).toBe(start.inner);

    await page.getByLabel('Lane "Labels"').uncheck();
    await expect.poll(() => size('short')).toBeLessThan(start.short);
    await expect.poll(() => size('source')).toBe(start.inner);

    await page.getByLabel('All lanes').uncheck();
    await expect.poll(() => size('source')).toBeLessThan(start.inner);
    await page.getByLabel('Lane "Labels"').check();
    await expect.poll(() => size('short')).toBe(start.short);
    await expect.poll(() => size('source')).toBeLessThan(start.inner);

    await page.getByRole('button', { name: 'Reset' }).click();
    await expect.poll(() => size('source')).toBe(start.inner);

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByLabel('Equal lane widths').uncheck();
    await expect.poll(() => size('source')).toBeLessThan(start.inner);
    await expect(page.getByLabel('All lanes')).not.toBeChecked();
    await expect(page.getByLabel('Lane "Labels"')).not.toBeChecked();
    expect(errors).toEqual([]);
  });
});
