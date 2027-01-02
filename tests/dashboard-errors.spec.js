// Errors of the library are visible for the page that uses it (#25).
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { FIXTURE_URL, baselineData, loadDashboard } from './helpers/api-hooks.js';

const UNKNOWN_TYPE = { nodes: [{ id: 'a', label: 'A', type: 'NoSuchType' }], edges: [] };

async function openFixture(page) {
  await page.goto(FIXTURE_URL);
  await page.waitForFunction(() => typeof window.buildDashboard === 'function');
  await page.evaluate(() => {
    /** Draws a layout change while this dashboard loads, before its zoom is set up. */
    window.changeLayoutEarly = (dashboard) => {
      const create = dashboard.createDashboard;
      dashboard.createDashboard = async function (...args) {
        await create.apply(this, args);
        this.main.root = this._dashboardRoot;
        this.onMainDisplayChange();
        await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
      };
    };
  });
}

/** The errors that nobody caught, and the warnings and errors in the console. */
function collectReports(page) {
  const reports = { uncaught: [], console: [] };
  page.on('pageerror', (error) => reports.uncaught.push(error.message));
  page.on('console', (message) => {
    if (['warning', 'error'].includes(message.type())) reports.console.push(message.text());
  });
  return reports;
}

test.describe('The ready promise', () => {
  const isReady = () => document.querySelector('#graph').dataset.flowdashReady === 'true';

  test('createAndInitDashboard() returns at once, and ready resolves after loading', async ({
    page,
  }) => {
    await openFixture(page);
    const states = await page.evaluate(
      async ([data, readyState]) => {
        const check = new Function(`return (${readyState})()`);
        const dashboard = window.flowDashboard.createAndInitDashboard(data, '#graph');
        const before = check();
        await dashboard.ready;
        return { before, after: check(), drawn: Boolean(dashboard.main.root) };
      },
      [baselineData(), isReady.toString()],
    );
    expect(states).toEqual({ before: false, after: true, drawn: true });
  });

  for (const situation of ['', ', also after an early layout change', ', also pre-rendered']) {
    test(`the page can zoom after ready when zoomToRoot is off${situation}`, async ({ page }) => {
      const preRendered = situation.includes('pre-rendered');
      if (preRendered) {
        // Slow frames: the status rules are still waiting for theirs at `ready`
        await page.addInitScript(() => {
          const request = window.requestAnimationFrame;
          window.requestAnimationFrame = (f) => setTimeout(() => request.call(window, f), 150);
        });
      }
      await openFixture(page);
      const input = preRendered
        ? JSON.parse(readFileSync('dashboard/data/dwh-5.prerender.json', 'utf8'))
        : baselineData();
      input.settings = { ...input.settings, zoomToRoot: false };
      const zoomed = await page.evaluate(
        async ([data, early, wait]) => {
          const dashboard = new window.flowDashboard.Dashboard(data);
          if (early) window.changeLayoutEarly(dashboard);
          dashboard.initialize('#graph');
          const leaf = (nodes) =>
            nodes[0].children?.length ? leaf(nodes[0].children) : nodes[0].id;
          const zoom = async (start) => {
            start();
            await new Promise((resolve) => setTimeout(resolve, 1500));
            return dashboard.main.transform.k;
          };
          const id = leaf(data.nodes);
          await dashboard.ready;
          if (wait) await dashboard.afterRender();
          return {
            node: await zoom(() => dashboard.zoomToNodeById(id)),
            graph: await zoom(() => dashboard.zoomToRoot()),
          };
        },
        [input, situation.includes('early'), preRendered],
      );
      expect(zoomed.node).toBeGreaterThan(zoomed.graph * 1.5);
    });
  }

  test('loadDashboardFromFile() gives a dashboard with ready', async ({ page }) => {
    await page.route('**/data/small.json', (route) => route.fulfill({ json: baselineData() }));
    await openFixture(page);
    await page.evaluate(async () => {
      const dashboard = await window.flowDashboard.loadDashboardFromFile('#graph', 'small.json');
      await dashboard.ready;
    });
    expect(await page.evaluate(isReady)).toBe(true);
  });

  test('ready rejects when loading fails, and the page can catch it', async ({ page }) => {
    const reports = collectReports(page);
    await openFixture(page);
    const message = await page.evaluate(async (data) => {
      const dashboard = window.flowDashboard.createAndInitDashboard(data, '#graph');
      return dashboard.ready.then(
        () => 'resolved',
        (error) => error.message,
      );
    }, UNKNOWN_TYPE);
    expect(message).toBe('flowdash: the data has no nodes that can be drawn');
    expect(reports.uncaught).toEqual([]);
  });

  test('the browser reports a failure once when the page does not catch it', async ({ page }) => {
    const reports = collectReports(page);
    await openFixture(page);
    await page.evaluate((data) => {
      window.flowDashboard.createAndInitDashboard(data, '#graph');
    }, UNKNOWN_TYPE);
    await expect.poll(() => reports.uncaught.length).toBeGreaterThan(0);
    await page.waitForTimeout(200);
    expect(reports.uncaught).toEqual([expect.stringContaining('no nodes that can be drawn')]);
  });

  test('ready is null before initialize(), and resolves when destroy() stops the loading', async ({
    page,
  }) => {
    await openFixture(page);
    const result = await page.evaluate(async (data) => {
      const dashboard = new window.flowDashboard.Dashboard(data);
      const before = dashboard.ready;
      const returned = dashboard.initialize('#graph');
      const same = returned === dashboard.ready;
      dashboard.destroy();
      await dashboard.ready;
      return { before, same };
    }, baselineData());
    expect(result).toEqual({ before: null, same: true });
  });
});

test('the settings of the edge demos can be shown', async ({ page }) => {
  const reports = collectReports(page);
  for (const name of ['grid', 'hshifted', 'vshifted', 'vshifted2', 'stair-up', 'stair-down']) {
    await page.goto(`/10_edges/01_simple-tests/edge-${name}.html`);
    await expect(page.locator('#graph')).toHaveAttribute('data-flowdash-ready', 'true');
  }
  // Going to the next page can stop a request of the demo's own navigation
  expect(reports.console.filter((text) => text.startsWith('flowdash:'))).toEqual([]);
  expect(reports.uncaught).toEqual([]);
});

test.describe('Errors that do not stop the dashboard', () => {
  test('a layout change during loading has the same result as one after it', async ({ page }) => {
    await loadDashboard(page, baselineData());
    const view = () => page.evaluate(() => ({ ...window.dashboard.main.transform }));
    await page.evaluate(() => window.dashboard.onMainDisplayChange());
    await expect.poll(async () => (await view()).k).not.toBe(1);
    const expected = await view();

    const reports = collectReports(page);
    await openFixture(page);
    await page.evaluate(async (data) => {
      const dashboard = new window.flowDashboard.Dashboard(data);
      window.dashboard = dashboard;
      window.changeLayoutEarly(dashboard);
      await dashboard.initialize('#graph');
    }, baselineData());
    await expect.poll(async () => (await view()).k).toBeCloseTo(expected.k, 3);
    const actual = await view();
    expect(actual.x).toBeCloseTo(expected.x, 0);
    expect(actual.y).toBeCloseTo(expected.y, 0);
    expect(reports).toEqual({ uncaught: [], console: [] });
  });

  test('an error in the work after a layout change is reported, and the rest goes on', async ({
    page,
  }) => {
    await loadDashboard(page, baselineData());
    const reports = collectReports(page);
    await page.evaluate(async () => {
      const { dashboard } = window;
      dashboard.zoomManager.handleLayoutChange = () => {
        throw new Error('broken on purpose');
      };
      const rendered = new Promise((resolve) => dashboard.once('render', resolve));
      dashboard.onMainDisplayChange();
      await rendered;
    });
    expect(reports.uncaught).toEqual([]);
    expect(reports.console.join('\n')).toMatch(/flowdash: the view could not.*broken on purpose/s);
  });

  test('an error in applySettings is reported, and the dashboard still loads', async ({ page }) => {
    await page.route('**/data/small.json', (route) => route.fulfill({ json: baselineData() }));
    const reports = collectReports(page);
    await openFixture(page);
    await page.evaluate(async () => {
      const broken = () => {
        throw new Error('broken on purpose');
      };
      const { loadDashboardFromFile } = window.flowDashboard;
      const dashboard = await loadDashboardFromFile('#graph', 'small.json', broken);
      await dashboard.ready;
    });
    expect(reports.console.join('\n')).toMatch(/applySettings threw.*broken on purpose/s);
  });
});
