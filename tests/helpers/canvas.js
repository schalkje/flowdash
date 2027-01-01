/**
 * Locating and measuring what is drawn on the main canvas of a dashboard page.
 *
 * The minimap draws a copy of every node and edge in an SVG of its own, with
 * the same classes and ids. A page-wide locator such as
 * `page.locator('g.lane')` therefore finds each element twice as soon as the
 * minimap has been drawn. Locate nodes and edges through `canvas(page)`.
 */
import { expect } from '@playwright/test';

export const CANVAS = '#graph';

/** @param {import('@playwright/test').Page} page */
export function canvas(page) {
  return page.locator(CANVAS);
}

/** The group of one node on the main canvas. Ids may start with a digit. */
export function nodeById(page, id) {
  return canvas(page).locator(`g[id="${id}"]`);
}

/** The collapse/expand button of one container, not those of its children. */
export function zoomButton(node) {
  return node.locator(':scope > g.zone-header > g.zoom-button');
}

/**
 * Opens a demo page and waits until it has loaded: the first node is on the main
 * canvas, the first zoom is done and the drawing no longer changes.
 *
 * A page that keeps moving by itself needs `stop`, which is called first and ends that.
 */
export async function openDemo(page, path, { stop = async () => {} } = {}) {
  await page.goto(path);
  await expect(canvas(page).locator('g.dashboard > g').first()).toBeAttached({ timeout: 15000 });
  await stop();
  // With `zoomToRoot`, the first zoom selects the outermost node.
  await page.waitForFunction(
    () => {
      const dashboard = /** @type {any} */ (window).flowdash;
      if (!dashboard?.main?.root) return false;
      return !dashboard.data.settings.zoomToRoot || dashboard.hasSelection();
    },
    null,
    { timeout: 15000 },
  );
  await settled(page);
}

/**
 * Waits until the drawing no longer changes: the same transforms and sizes in
 * three samples in a row, 100 ms apart.
 */
export async function settled(page) {
  await page.waitForFunction(
    (scope) => {
      const parts = document.querySelectorAll(`${scope} g, ${scope} rect`);
      const now = [...parts]
        .map((e) => ['transform', 'width', 'height'].map((a) => e.getAttribute(a)).join())
        .join(';');
      const w = /** @type {any} */ (window);
      w.__same = w.__last === now ? (w.__same || 0) + 1 : 0;
      w.__last = now;
      if (w.__same < 3) return false;
      delete w.__last;
      delete w.__same;
      return true;
    },
    CANVAS,
    { polling: 100, timeout: 15000 },
  );
}

/**
 * The box of a node's own shape in dashboard units, with every transform
 * between the shape and the dashboard applied, so boxes of nodes at different
 * depths can be compared. The `x` and `y` attributes of a shape cannot: they
 * are relative to the node itself. Zoom level and borders have no effect.
 * `part` selects another element of the node, such as its label.
 */
export async function boxOf(
  node,
  part = ':scope > .shape, :scope > g.zone-container > rect.container-shape',
) {
  return node.evaluate((g, selector) => {
    const shape = g.querySelector(selector);
    const root = g.closest('g.dashboard');
    const bbox = shape.getBBox();
    const m = root.getScreenCTM().inverse().multiply(shape.getScreenCTM());
    const x = bbox.x * m.a + m.e;
    const y = bbox.y * m.d + m.f;
    const width = bbox.width * m.a;
    const height = bbox.height * m.d;
    return {
      x,
      y,
      width,
      height,
      right: x + width,
      bottom: y + height,
      centerX: x + width / 2,
      centerY: y + height / 2,
    };
  }, part);
}

/** The box of the label of a rectangular or circle node, as `boxOf`. */
export const labelBoxOf = (node) => boxOf(node, ':scope > text');

/** The boxes of every node the locator finds, in document order. */
export async function boxesOf(nodes) {
  return Promise.all((await nodes.all()).map((node) => boxOf(node)));
}

/** Asserts that `inner` lies within `outer`, below its header. */
export function expectInside(inner, outer, headerHeight = 10) {
  expect(inner.x).toBeGreaterThanOrEqual(outer.x);
  expect(inner.right).toBeLessThanOrEqual(outer.right);
  expect(inner.y).toBeGreaterThanOrEqual(outer.y + headerHeight);
  expect(inner.bottom).toBeLessThanOrEqual(outer.bottom);
}
