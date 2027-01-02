import { expect, test } from '@playwright/test';
import { canvas, nodeById } from './helpers/canvas.js';
import { FIXTURE_URL, baselineData, loadDashboard } from './helpers/api-hooks.js';

const EDGE = 'leaf-a1--SSIS--leaf-b1';

function data(settings = {}) {
  const input = baselineData({ minimap: { enabled: true, mode: 'always' }, ...settings });
  input.edges = [{ source: 'leaf-a1', target: 'leaf-b1', type: 'SSIS', isActive: true }];
  return input;
}

const edge = (page) => canvas(page).locator(`g.edge[id="${EDGE}"]`);
const outermost = (page) => canvas(page).locator('g.dashboard > g.selected');

/** What a dashboard adds to the page, outside and inside its SVG. */
const leftovers = (page, host = '#graph-host') =>
  page.locator(host).evaluate((element) => ({
    svg: element.querySelectorAll(':scope > svg').length,
    inSvg: element.querySelectorAll(':scope > svg > *').length,
    besideSvg: [...element.children].filter((e) => e.tagName !== 'svg').map((e) => e.className),
    ready: element.querySelectorAll('[data-flowdash-ready]').length,
  }));
const NOTHING = { svg: 1, inSvg: 0, besideSvg: [], ready: 0 };

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

/** Moves the view, double-clicks the background and expects the whole graph in view again. */
async function expectBackgroundZoom(page, name = 'dashboard', selector = '#graph') {
  await page.evaluate((key) => {
    const { svg, zoom } = window[key].main;
    svg.interrupt();
    svg.call(zoom.transform, window.d3.zoomIdentity.translate(900, 900).scale(5));
  }, name);
  await page.locator(selector).dispatchEvent('dblclick');
  await expect
    .poll(() => page.evaluate((key) => window[key].main.transform.k, name))
    .toBeLessThan(4.5);
  await expect(page.locator(`${selector} g.dashboard > g.selected`)).toHaveCount(1);
}

/** Adds a second dashboard with an SVG of its own, as `window.second`. */
const addSecond = (page, input) =>
  page.evaluate(async (d) => {
    const host = document.createElement('div');
    host.id = 'second-host';
    host.innerHTML = '<svg id="second-graph" class="canvas" width="800" height="600"></svg>';
    document.body.appendChild(host);
    window.second = new window.flowDashboard.Dashboard(d);
    await window.second.initialize('#second-graph');
  }, input);

test.describe('Refreshing the data', () => {
  test('one background double-click zooms once, however often setData() was called', async ({
    page,
  }) => {
    await loadDashboard(page, data());
    const calls = await page.evaluate(async (input) => {
      for (let i = 0; i < 3; i++) {
        await window.dashboard.setData(JSON.parse(JSON.stringify(input)));
      }
      let count = 0;
      const original = window.dashboard.handleNodeDblClick;
      window.dashboard.handleNodeDblClick = function (...args) {
        count += 1;
        return original.apply(this, args);
      };
      document
        .querySelector('#graph')
        .dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      return count;
    }, data());
    expect(calls).toBe(1);
    await expectBackgroundZoom(page);
  });
});

test.describe('destroy()', () => {
  for (const fullscreen of [false, true]) {
    test(`removes every listener${fullscreen ? ', also in fullscreen' : ''}`, async ({ page }) => {
      await page.addInitScript(() => {
        const { addEventListener: add, removeEventListener: remove } = EventTarget.prototype;
        const live = [];
        const name = (target) =>
          target === window ? 'window' : /** @type {any} */ (target)?.id === 'graph' ? 'svg' : null;
        window.liveListeners = () => live.map((l) => `${l.on} ${l.type}`).sort();
        EventTarget.prototype.addEventListener = function (type, fn, options) {
          const on = name(this ?? window);
          if (on && fn && !live.some((l) => l.on === on && l.type === type && l.fn === fn)) {
            live.push({ on, type, fn });
          }
          return add.call(this, type, fn, options);
        };
        EventTarget.prototype.removeEventListener = function (type, fn, options) {
          const on = name(this ?? window);
          const i = live.findIndex((l) => l.on === on && l.type === type && l.fn === fn);
          if (i >= 0) live.splice(i, 1);
          return remove.call(this, type, fn, options);
        };
      });
      await page.goto(FIXTURE_URL);
      await page.waitForFunction(() => typeof window.buildDashboard === 'function');
      const before = await page.evaluate(() => window.liveListeners());

      await page.evaluate((input) => window.buildDashboard(input), data());
      await page.evaluate((input) => window.dashboard.setData(input), data());
      if (fullscreen) {
        await page.locator('.fullscreen-toggle').dispatchEvent('click');
        await expect(canvas(page)).toHaveClass(/flowdash-fullscreen/);
      }
      const during = await page.evaluate(() => window.liveListeners());
      expect(during.filter((l) => l === 'window resize')).toHaveLength(fullscreen ? 2 : 1);
      expect(during).toContain('svg dblclick');

      await page.evaluate(() => window.dashboard.destroy());
      expect(await page.evaluate(() => window.liveListeners())).toEqual(before);
      await expect(canvas(page)).not.toHaveClass(/fullscreen/);
    });
  }

  // Milliseconds after the dashboard says it is ready, on a clock the test controls.
  for (const moment of [0, 20, 60, 110, 300, 700, 2500, 5000]) {
    test(`leaves nothing that acts later, ${moment} ms after loading`, async ({ page }) => {
      const errors = collectErrors(page);
      await page.clock.install();
      await page.goto(FIXTURE_URL);
      await page.waitForFunction(() => typeof window.buildDashboard === 'function');
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 60000));
      await page.evaluate(
        (input) => {
          window.buildDashboard(input);
        },
        data({ zoomToRoot: true }),
      );
      await expect(async () => {
        await page.clock.runFor(5);
        expect(await canvas(page).getAttribute('data-flowdash-ready')).toBe('true');
      }).toPass({ intervals: [0], timeout: 15000 });
      await page.clock.runFor(moment);
      const after = await page.evaluate(() => {
        // A click and two animations are under way.
        const { dashboard } = window;
        dashboard.selectNode(dashboard.main.root.getNode('leaf-a1'));
        dashboard.zoomReset();
        dashboard.main.root.getNode('lane-b').collapse();
        dashboard.destroy();
        return document.body.innerHTML;
      });
      expect(await leftovers(page)).toEqual(NOTHING);
      await page.clock.runFor(8000);
      expect(await page.evaluate(() => document.body.innerHTML)).toBe(after);
      expect(errors).toEqual([]);
    });
  }

  test('a new dashboard in the same element works', async ({ page }) => {
    const errors = collectErrors(page);
    await loadDashboard(page, data());
    await page.evaluate(() => window.dashboard.destroy());
    expect(await leftovers(page)).toEqual(NOTHING);

    await page.evaluate((input) => window.buildDashboard(input), data());
    await expect(nodeById(page, 'leaf-a1')).toHaveCount(1);
    await expect(edge(page)).toHaveCount(1);
    await expect(page.locator('#graph-host .zoom-cockpit')).toHaveCount(1);
    await expect(page.locator('#graph-host .fullscreen-toggle')).toHaveCount(1);
    await expectBackgroundZoom(page);
    expect(errors).toEqual([]);
  });

  test('does nothing before initialize() and the second time', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(FIXTURE_URL);
    await page.waitForFunction(() => typeof window.buildDashboard === 'function');
    await page.evaluate(async (input) => {
      window.dashboard = new window.flowDashboard.Dashboard(input);
      window.dashboard.destroy();
      await window.dashboard.initialize('#graph');
    }, data());
    await expect(nodeById(page, 'leaf-a1')).toHaveCount(1);

    await page.evaluate(() => {
      window.dashboard.destroy();
      window.dashboard.destroy();
    });
    expect(await leftovers(page)).toEqual(NOTHING);

    // A destroyed dashboard stays gone.
    await page.evaluate(async (input) => {
      await window.dashboard.setData(input);
      await window.dashboard.initialize('#graph');
    }, data());
    expect(await leftovers(page)).toEqual(NOTHING);
    expect(errors).toEqual([]);
  });

  for (const method of ['initialize', 'setData']) {
    test(`during ${method}() leaves nothing drawn, at every pause`, async ({ page }) => {
      const errors = collectErrors(page);
      await page.goto(FIXTURE_URL);
      await page.waitForFunction(() => typeof window.buildDashboard === 'function');
      const pauses = await page.evaluate(
        async ({ input, name }) => {
          const copy = () => JSON.parse(JSON.stringify(input));
          const problems = [];
          let pause = 0;
          for (let reached = true; reached; ) {
            pause += 1;
            reached = false;
            const dashboard = new window.flowDashboard.Dashboard(copy());
            if (name === 'setData') await dashboard.initialize('#graph');
            const wait = dashboard._yieldToMain;
            let count = 0;
            dashboard._yieldToMain = function () {
              const waiting = wait.call(this);
              count += 1;
              if (count === pause) {
                reached = true;
                this.destroy();
              }
              return waiting;
            };
            await dashboard[name](name === 'setData' ? copy() : '#graph');
            dashboard.destroy();
            await new Promise((resolve) => setTimeout(resolve, 60));
            const host = document.querySelector('#graph-host');
            if (host.children.length !== 1 || host.querySelector('svg').children.length) {
              problems.push(`pause ${pause}: ${host.innerHTML.slice(0, 200)}`);
            }
          }
          return { count: pause - 1, problems };
        },
        { input: data({ zoomToRoot: true }), name: method },
      );
      expect(pauses.problems).toEqual([]);
      expect(pauses.count).toBeGreaterThan(4);
      expect(errors).toEqual([]);
    });
  }

  // Each starts something that ends in a promise, and destroys the dashboard at once.
  for (const [name, start] of [
    ['afterRender()', (d) => (d.main.root.getNode('lane-b').collapse(), d.afterRender())],
    ['panToBounds()', (d) => d.panToBounds({ x: 0, y: 0, width: 10, height: 10 })],
  ]) {
    test(`settles a pending ${name}`, async ({ page }) => {
      const errors = collectErrors(page);
      await loadDashboard(page, data());
      const outcome = await page.evaluate(async (source) => {
        const { dashboard } = window;
        dashboard.main.root.getNode('lane-a').collapse();
        await dashboard.afterRender();
        const pending = new Function(`return ${source}`)()(dashboard);
        dashboard.destroy();
        const late = new Promise((resolve) => setTimeout(() => resolve('pending'), 2000));
        const settled = Promise.all([pending, dashboard.afterRender()]).then(() => 'settled');
        return Promise.race([settled, late]);
      }, start.toString());
      expect(outcome).toBe('settled');
      expect(errors).toEqual([]);
    });
  }

  for (const [what, selector, wheel] of [
    ['view', '#graph', ''],
    ['view', '#graph', ' with a turn of the wheel'],
    ['view', '#graph', ' just after a turn of the wheel'],
    ['minimap', '#graph-host .minimap-svg', ''],
    ['minimap', '#graph-host .minimap-svg', ' just after a turn of the wheel'],
  ]) {
    test(`ends a drag of the ${what}${wheel}`, async ({ page }) => {
      const errors = collectErrors(page);
      const input = data();
      input.settings.minimap.pinned = true;
      await loadDashboard(page, input);
      await expect(page.locator('#graph-host .iris')).toHaveCount(1);
      // The loading overlay covers everything until loading has finished.
      await expect(page.locator('.flowdash-loading-container:visible')).toHaveCount(0);
      const position = () =>
        page.evaluate(() => {
          // The view, and the position d3 keeps on the element for the next drag.
          const { transform, svg } = window.dashboard.main;
          const { __zoom: kept } = svg.node();
          return [transform.x, transform.y, kept.x, kept.y];
        });
      const before = await position();
      const box = await page.locator(selector).boundingBox();
      const [x, y] =
        what === 'view'
          ? [box.x + 20, box.y + box.height / 2]
          : [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.move(x, y);
      if (wheel.includes('after')) {
        // In one go, as d3 waits 150 ms for the next turn
        await page.evaluate(
          ([target, clientX, clientY]) => {
            const at = { clientX, clientY, bubbles: true, cancelable: true, view: window };
            const element = document.elementFromPoint(clientX, clientY);
            if (!element.closest(target)) throw new Error(`Not in ${target}`);
            element.dispatchEvent(new WheelEvent('wheel', { ...at, deltaY: -20 }));
            element.dispatchEvent(new MouseEvent('mousedown', at));
          },
          [selector, x, y],
        );
        await page.waitForTimeout(200); // d3 has stopped waiting by then
      } else {
        await page.mouse.down();
      }
      await page.mouse.move(x + 15, y + 10, { steps: 3 });
      await expect.poll(position).not.toEqual(before);
      // d3 adds a turn of the wheel to the drag that is under way.
      if (wheel.includes('with')) {
        await page
          .locator(selector)
          .dispatchEvent('wheel', { deltaY: -20, clientX: x, clientY: y });
      }

      await page.evaluate(() => window.dashboard.destroy());
      await page.mouse.move(x + 30, y + 20, { steps: 3 });
      expect(errors).toEqual([]);

      // A new dashboard takes the element over while the button is still down.
      await page.evaluate((d) => window.buildDashboard(d), input);
      const fresh = await position();
      await page.mouse.move(x + 60, y + 40, { steps: 5 });
      await page.mouse.up();
      expect(await position()).toEqual(fresh);
      // d3 turns text selection off during a drag.
      const selection = () => {
        const { style } = document.documentElement;
        return style.userSelect || style.webkitUserSelect || '';
      };
      expect(await page.evaluate(selection)).toBe('');
      expect(errors).toEqual([]);
    });
  }

  test('keeps the loading overlay away afterwards', async ({ page }) => {
    await loadDashboard(page, data());
    await page.evaluate(() => {
      window.dashboard.destroy();
      window.dashboard.showLoading();
      window.dashboard.setLoadingStage('late');
      window.dashboard.hideLoading();
    });
    expect(await leftovers(page)).toEqual(NOTHING);
  });

  test('leaves another dashboard on the page alone', async ({ page }) => {
    const errors = collectErrors(page);
    await loadDashboard(page, data());
    await addSecond(page, data());
    await expect(page.locator('#second-host .zoom-cockpit')).toHaveCount(1);
    await page.evaluate(() => window.dashboard.destroy());

    expect(await leftovers(page)).toEqual(NOTHING);
    await expect(page.locator('#second-host .zoom-cockpit')).toHaveCount(1);
    await expect(page.locator('#second-host .fullscreen-toggle')).toHaveCount(1);
    await expectBackgroundZoom(page, 'second', '#second-graph');
    const leaf = page.locator('#second-graph g[id="leaf-a1"]');
    await leaf.dispatchEvent('click');
    await expect(leaf).toHaveClass(/\bselected\b/);
    expect(errors).toEqual([]);
  });

  test('does not leave a loading layer over another dashboard', async ({ page }) => {
    await loadDashboard(page, data());
    const layer = await page.evaluate(async (input) => {
      const copy = () => JSON.parse(JSON.stringify(input));
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.id = 'beside';
      svg.setAttribute('width', '400');
      svg.setAttribute('height', '300');
      document.getElementById('graph-host').appendChild(svg);
      const second = new window.flowDashboard.Dashboard(copy());
      await second.initialize('#beside');
      await second.setData(copy());
      await window.dashboard.setData(copy());
      // Both overlays are in one container now. Wait until both are hidden.
      const shown = () =>
        [...document.querySelectorAll('.flowdash-loading-container')].filter(
          (element) => element.style.display !== 'none' && element.style.pointerEvents !== 'none',
        ).length;
      while (shown()) await new Promise((resolve) => setTimeout(resolve, 100));

      window.dashboard.showLoading();
      const during = shown();
      window.dashboard.destroy();
      return { during, after: shown() };
    }, data());
    expect(layer).toEqual({ during: 1, after: 0 });
  });

  test('makes late calls do nothing, however early it came', async ({ page }) => {
    await page.goto(FIXTURE_URL);
    await page.waitForFunction(() => typeof window.buildDashboard === 'function');
    const result = await page.evaluate(async (input) => {
      const copy = () => JSON.parse(JSON.stringify(input));
      const box = { x: 0, y: 0, width: 10, height: 10 };
      const calls = {
        zoomIn: [],
        zoomOut: [],
        zoomReset: [],
        zoomToRoot: [],
        zoomToNodeById: ['leaf-a1'],
        zoomToBoundingBox: [box],
        deselectAll: [],
        getSelectedNodes: [],
        getStructure: [],
        getNodeBounds: ['leaf-a1'],
        getDatasetNodeIds: ['ds-shared'],
        updateNodeStatus: ['leaf-a1', 'Ready'],
        updateDatasetStatus: ['ds-shared', 'Ready'],
        updateNodeStatuses: [[{ id: 'leaf-a1', status: 'Ready' }]],
        setStatusToNodeById: ['leaf-a1', 'Ready'],
        setNodeClass: ['leaf-a1', 'late', true],
        setValidationMode: ['icon'],
        setValidationLoudError: [true],
        setValidationIndicatorSize: [12],
        clearValidationStateById: ['leaf-a1', 'left'],
        showLoading: [],
        hideLoading: [],
        panToBounds: [box],
        revealNode: ['leaf-a1'],
        relayout: ['leaf-a1'],
        removeNode: ['leaf-a1'],
        addNode: ['lane-a', { id: 'late', label: 'late', type: 'node' }],
        batch: [() => {}],
      };
      const problems = [];
      let pause = 0;
      for (let reached = true; reached; pause += 1) {
        const dashboard = new window.flowDashboard.Dashboard(copy());
        const wait = dashboard._yieldToMain;
        let count = 0;
        reached = false;
        dashboard._yieldToMain = function () {
          const waiting = wait.call(this);
          count += 1;
          if (count === pause) {
            reached = true;
            this.destroy();
          }
          return waiting;
        };
        const loading = dashboard.initialize('#graph');
        // The first time at once, before any pause.
        if (pause === 0) {
          reached = true;
          dashboard.destroy();
        }
        await loading;
        dashboard.destroy();
        for (const [name, args] of Object.entries(calls)) {
          try {
            await dashboard[name](...args);
          } catch (error) {
            problems.push(`pause ${pause}, ${name}: ${error.message}`);
          }
        }
      }
      return { pauses: pause, problems };
    }, data());
    expect(result.problems).toEqual([]);
    expect(result.pauses).toBeGreaterThan(4);
    expect(await leftovers(page)).toEqual(NOTHING);
  });

  test('keeps what the page supplied: the viewBox and the fullscreen button', async ({ page }) => {
    await page.goto(FIXTURE_URL);
    await page.waitForFunction(() => typeof window.buildDashboard === 'function');
    const sizes = await page.evaluate(async (input) => {
      const host = document.createElement('div');
      host.style.width = '600px';
      host.innerHTML = `<svg id="own" viewBox="0 0 1200 800" style="width: 100%"></svg>
        <div class="fullscreen-overlay"><button class="fullscreen-toggle">Full</button></div>`;
      document.body.appendChild(host);
      const measured = [];
      for (let i = 0; i < 2; i += 1) {
        const dashboard = new window.flowDashboard.Dashboard(JSON.parse(JSON.stringify(input)));
        await dashboard.initialize('#own');
        // A refresh must not take the dashboard's own viewBox for the page's.
        await dashboard.setData(JSON.parse(JSON.stringify(input)));
        measured.push([dashboard.main.width, dashboard.main.height]);
        dashboard.destroy();
      }
      return measured;
    }, data());
    expect(sizes).toEqual([
      [600, 400],
      [600, 400],
    ]);
    await expect(page.locator('#own')).toHaveAttribute('viewBox', '0 0 1200 800');
    const button = page.locator('.fullscreen-overlay > .fullscreen-toggle');
    await expect(button).toHaveText('Full');
    await button.dispatchEvent('click');
    await expect(page.locator('#own')).not.toHaveClass(/flowdash-fullscreen/);
  });

  const addPageButton = (page, handler) =>
    page.evaluate((hasHandler) => {
      window.clicks = 0;
      const overlay = document.createElement('div');
      overlay.className = 'fullscreen-overlay';
      overlay.innerHTML = '<button class="fullscreen-toggle"><i class="icon"></i> Full</button>';
      const host = document.getElementById('graph-host');
      host.appendChild(overlay);
      window.pageIcon = overlay.querySelector('.icon');
      if (hasHandler) {
        overlay.firstChild.onclick = () => {
          window.clicks += 1;
        };
      }
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.id = 'beside';
      svg.setAttribute('width', '400');
      svg.setAttribute('height', '300');
      host.appendChild(svg);
    }, handler);
  const start = (page, name, selector) =>
    page.evaluate(
      async ([key, target, input]) => {
        window[key] = new window.flowDashboard.Dashboard(input);
        await window[key].initialize(target);
      },
      [name, selector, data()],
    );

  for (const order of [
    ['first', 'second'],
    ['second', 'first'],
  ]) {
    test(`gives the page's button back after two dashboards, the ${order[0]} one first`, async ({
      page,
    }) => {
      await page.goto(FIXTURE_URL);
      await page.waitForFunction(() => typeof window.buildDashboard === 'function');
      await addPageButton(page, true);
      await start(page, 'first', '#graph');
      await start(page, 'second', '#beside');
      const button = page.locator('.fullscreen-toggle');
      await expect(button).toHaveText('⤢');
      for (const name of order) await page.evaluate((key) => window[key].destroy(), name);

      expect(await button.innerHTML()).toBe('<i class="icon"></i> Full');
      expect(await page.evaluate(() => window.pageIcon.isConnected)).toBe(true);
      await button.dispatchEvent('click');
      expect(await page.evaluate(() => window.clicks)).toBe(1);
      await expect(page.locator('.flowdash-fullscreen')).toHaveCount(0);
    });
  }

  test('works for two dashboards in the same SVG, the newest first', async ({ page }) => {
    await page.goto(FIXTURE_URL);
    await page.waitForFunction(() => typeof window.buildDashboard === 'function');
    await start(page, 'first', '#graph');
    await start(page, 'second', '#graph');
    await page.evaluate(() => {
      window.second.destroy();
      window.first.destroy();
    });
    expect(await leftovers(page)).toEqual(NOTHING);
  });

  test('leaves a drag of another dashboard alone', async ({ page }) => {
    await page.goto(FIXTURE_URL);
    await page.waitForFunction(() => typeof window.buildDashboard === 'function');
    await addPageButton(page, false);
    await start(page, 'first', '#graph');
    await start(page, 'second', '#beside');
    await expect(page.locator('.flowdash-loading-container:visible')).toHaveCount(0);
    const moved = await page.evaluate(async () => {
      const send = (target, type, x, more = {}) => {
        const at = { clientX: x, clientY: 100, bubbles: true, cancelable: true, view: window };
        const Event = type === 'wheel' ? WheelEvent : MouseEvent;
        target.dispatchEvent(new Event(type, { ...at, ...more }));
      };
      const [one, two] = [window.first, window.second].map(({ main }) => main.svg.node());
      // A drag that ends, for d3, with a turn of the wheel after it
      send(one, 'mousedown', 100);
      send(window, 'mousemove', 120);
      send(one, 'wheel', 120, { deltaY: -20 });
      send(window, 'mouseup', 120);
      send(one, 'wheel', 120, { deltaY: -20 });
      await new Promise((resolve) => setTimeout(resolve, 300));

      send(two, 'mousedown', 100);
      send(window, 'mousemove', 120);
      window.first.destroy();
      const { x } = window.second.main.transform;
      send(window, 'mousemove', 150);
      send(window, 'mouseup', 150);
      return window.second.main.transform.x - x;
    });
    expect(moved).toBeGreaterThan(0);
  });

  test('leaves a handler that the page set since on its button', async ({ page }) => {
    await page.goto(FIXTURE_URL);
    await page.waitForFunction(() => typeof window.buildDashboard === 'function');
    await addPageButton(page, false);
    await start(page, 'first', '#graph');
    await page.evaluate(() => {
      document.querySelector('.fullscreen-toggle').onclick = () => {
        window.clicks += 1;
      };
      window.first.destroy();
    });
    const button = page.locator('.fullscreen-toggle');
    expect(await button.innerHTML()).toBe('<i class="icon"></i> Full');
    await button.dispatchEvent('click');
    expect(await page.evaluate(() => window.clicks)).toBe(1);
  });

  test("removes flowdash's own button, also with a handler of the page", async ({ page }) => {
    await loadDashboard(page, data());
    await page.evaluate(() => {
      document.querySelector('#graph-host .fullscreen-toggle').onclick = () => {};
      window.dashboard.destroy();
    });
    expect(await leftovers(page)).toEqual(NOTHING);
  });

  test('gives shared buttons back to an older dashboard', async ({ page }) => {
    const errors = collectErrors(page);
    await loadDashboard(page, data());
    await page.evaluate(async (input) => {
      const zoomIn = document.createElement('button');
      zoomIn.id = 'zoom-in';
      document.body.appendChild(zoomIn);
      // Both in the same container, so they share the fullscreen button too.
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.id = 'beside';
      svg.setAttribute('width', '400');
      svg.setAttribute('height', '300');
      document.getElementById('graph-host').appendChild(svg);

      window.first = new window.flowDashboard.Dashboard(input);
      await window.first.initialize('#graph');
      window.second = new window.flowDashboard.Dashboard(input);
      await window.second.initialize('#beside');
      window.calls = [];
      for (const name of ['first', 'second']) {
        window[name].zoomIn = () => window.calls.push(name);
      }
    }, data());
    const zoomIn = page.locator('#zoom-in');
    const fullscreen = page.locator('#graph-host .fullscreen-toggle');

    await zoomIn.dispatchEvent('click');
    await page.evaluate(() => window.second.destroy());
    await zoomIn.dispatchEvent('click');
    expect(await page.evaluate(() => window.calls)).toEqual(['second', 'first']);
    await fullscreen.dispatchEvent('click');
    await expect(canvas(page)).toHaveClass(/flowdash-fullscreen/);
    await fullscreen.dispatchEvent('click');
    await expect(canvas(page)).not.toHaveClass(/flowdash-fullscreen/);

    await page.evaluate(() => window.first.destroy());
    await zoomIn.dispatchEvent('click');
    expect(await page.evaluate(() => window.calls)).toEqual(['second', 'first']);
    await expect(fullscreen).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('keeps late zoom calls away from a new dashboard', async ({ page }) => {
    const errors = collectErrors(page);
    await loadDashboard(page, data());
    const kept = await page.evaluate(async (input) => {
      const old = window.dashboard;
      const node = old.main.root.getNode('leaf-a1');
      old.destroy();
      await window.buildDashboard(input);
      const element = window.dashboard.main.svg.node();
      const before = String(element.__zoom);
      const box = { x: 500, y: 500, width: 10, height: 10 };
      await old.panToBounds(null);
      await old.panToBounds(box, { animate: false });
      old.zoomToBoundingBox(box);
      old.zoomToNode(node);
      old.zoomToRoot();
      old.zoomIn();
      old.zoomOut();
      old.zoomReset();
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return { before, after: String(element.__zoom) };
    }, data());
    expect(kept.after).toBe(kept.before);
    expect(errors).toEqual([]);
  });

  test('leaves a newer dashboard in the same element alone', async ({ page }) => {
    const errors = collectErrors(page);
    await loadDashboard(page, data());
    await expect(page.locator('#graph-host .zoom-cockpit')).toHaveCount(1);
    await page.evaluate(async (input) => {
      const old = window.dashboard;
      await window.buildDashboard(input);
      window.old = old;
    }, data());
    await expect(page.locator('#graph-host .zoom-cockpit')).toHaveCount(1);
    await page.evaluate(() => window.old.destroy());

    await expect(nodeById(page, 'leaf-a1')).toHaveCount(1);
    await expect(page.locator('#graph-host .zoom-cockpit')).toHaveCount(1);
    await expect(canvas(page)).toHaveAttribute('data-flowdash-ready', 'true');
    await expectBackgroundZoom(page);
    await page.locator('#graph-host .fullscreen-toggle').dispatchEvent('click');
    await expect(canvas(page)).toHaveClass(/flowdash-fullscreen/);

    await page.evaluate(() => window.dashboard.destroy());
    expect(await leftovers(page)).toEqual(NOTHING);
    expect(errors).toEqual([]);
  });
});

test.describe('The first selection after loading', () => {
  /** Loads with `zoomToRoot` on, and holds back the 100 ms timers that make the first selection. */
  async function loadHeld(page) {
    await page.addInitScript(() => {
      const original = window.setTimeout;
      const held = [];
      let holding = true;
      window.firstSelectionDone = 0;
      window.setTimeout = /** @type {any} */ (
        (fn, ms, ...args) => {
          if (ms !== 100) return original(fn, ms, ...args);
          const run = () => {
            fn(...args);
            window.firstSelectionDone += 1;
          };
          if (holding) return held.push(run);
          return original(run, ms);
        }
      );
      window.releaseFirstSelection = () => {
        holding = false;
        held.splice(0).forEach((run) => run());
      };
    });
    await loadDashboard(page, data({ zoomToRoot: true }));
    await expect(outermost(page)).toHaveCount(0);
  }

  async function release(page) {
    await page.evaluate(() => window.releaseFirstSelection());
    // One timer asks for a layout pass, the other makes the selection after it.
    await page.waitForFunction(() => window.firstSelectionDone >= 2);
  }

  const expectWholeGraph = (page) =>
    expect
      .poll(() =>
        page.evaluate(() => window.dashboard.main.transform.k / window.dashboard.main.fitK),
      )
      .toBeCloseTo(1, 1);

  test('keeps a node that was clicked a moment before', async ({ page }) => {
    await loadHeld(page);
    // The click selects the node after 250 ms, and the first selection comes before that.
    await page.evaluate(() => {
      const leaf = document.querySelector('#graph g[id="leaf-a1"]');
      leaf.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      window.releaseFirstSelection();
    });
    await page.waitForFunction(() => window.firstSelectionDone >= 2);
    await expect(nodeById(page, 'leaf-a1')).toHaveClass(/\bselected\b/);
    await expect(outermost(page)).toHaveCount(0);
    await expectWholeGraph(page);
  });

  test('keeps an edge that was clicked before', async ({ page }) => {
    await loadHeld(page);
    await edge(page).locator('path.path').dispatchEvent('click');
    await expect(edge(page)).toHaveClass(/\bselected\b/);
    await release(page);
    await expect(edge(page)).toHaveClass(/\bselected\b/);
    await expect(outermost(page)).toHaveCount(0);
    await expectWholeGraph(page);
  });

  test('keeps a node that was clicked before', async ({ page }) => {
    await loadHeld(page);
    const leaf = nodeById(page, 'leaf-a1');
    await leaf.dispatchEvent('click');
    await expect(leaf).toHaveClass(/\bselected\b/);
    await release(page);
    await expect(leaf).toHaveClass(/\bselected\b/);
    await expect(outermost(page)).toHaveCount(0);
    await expectWholeGraph(page);
  });

  test('is the outermost node without a click', async ({ page }) => {
    await loadHeld(page);
    await release(page);
    await expect(outermost(page)).toHaveCount(1);
    await expect(outermost(page)).toHaveAttribute('id', 'root');
    await expectWholeGraph(page);
  });
});
