import { test, expect } from '@playwright/test';
import { boxOf, canvas, nodeById, openDemo, settled } from './helpers/canvas.js';

const edges = (page) => canvas(page).locator('g.edge > path.path');

/** First and last point of an edge, in dashboard units. */
const endsOf = (page, id) =>
  canvas(page)
    .locator(`g.edge[id="${id}"] > path.path`)
    .evaluate((path) => {
      const root = path.closest('g.dashboard');
      const m = root.getScreenCTM().inverse().multiply(path.getScreenCTM());
      return [0, path.getTotalLength()].map((length) => {
        const p = path.getPointAtLength(length).matrixTransform(m);
        return { x: p.x, y: p.y };
      });
    });

function expectOnBorder(point, box, tolerance = 6) {
  expect(point.x).toBeGreaterThan(box.x - tolerance);
  expect(point.x).toBeLessThan(box.right + tolerance);
  expect(point.y).toBeGreaterThan(box.y - tolerance);
  expect(point.y).toBeLessThan(box.bottom + tolerance);
}

test.describe('Edges in one direction', () => {
  for (const [name, pairs, axis, sign] of [
    [
      'horizontal-ltr',
      [
        ['A', 'B'],
        ['B', 'C'],
      ],
      'x',
      1,
    ],
    [
      'horizontal-rtl',
      [
        ['C', 'B'],
        ['B', 'A'],
      ],
      'x',
      -1,
    ],
    [
      'vertical-ttb',
      [
        ['N1', 'N2'],
        ['N2', 'N3'],
      ],
      'y',
      1,
    ],
    [
      'vertical-btt',
      [
        ['N3', 'N2'],
        ['N2', 'N1'],
      ],
      'y',
      -1,
    ],
  ]) {
    test(`${name}: each edge runs from its source to its target`, async ({ page }) => {
      await openDemo(page, `/10_edges/01_basic/${name}.html`);
      await expect(edges(page)).toHaveCount(2);
      for (const [source, target] of pairs) {
        const [start, end] = await endsOf(page, `${source}--SSIS--${target}`);
        expectOnBorder(start, await boxOf(nodeById(page, source)));
        expectOnBorder(end, await boxOf(nodeById(page, target)));
        expect((end[axis] - start[axis]) * sign).toBeGreaterThan(0);
      }
    });
  }
});

test.describe('Edges between containers', () => {
  const inside = 'LA1--SSIS--LA2';
  const across = 'LA1--DataFlow--CB1';
  const edge = (page, id) => canvas(page).locator(`g.edge[id="${id}"] > path.path`);

  test.beforeEach(async ({ page }) => {
    await openDemo(page, '/10_edges/02_extended-tests/cross-containers.html');
    await expect(edges(page)).toHaveCount(4);
  });

  test('collapsing a container hides its inner edge and reroutes the others', async ({ page }) => {
    const before = await edge(page, across).getAttribute('d');

    await page.click('#collapseLane');
    await expect(edge(page, inside)).toHaveCount(0);
    await expect(edges(page)).toHaveCount(3);
    await expect(edge(page, across)).not.toHaveAttribute('d', before);
    await settled(page);
    expect(await edge(page, across).getAttribute('d')).not.toContain('NaN');

    await page.click('#expandLane');
    await expect(edges(page)).toHaveCount(4);
    await expect(edge(page, across)).toHaveAttribute('d', before);
  });

  test('clicking an edge selects it', async ({ page }) => {
    // Shortly after loading, the dashboard selects its outermost node and clears
    // any other selection, so an earlier click would be undone (#58).
    await expect(canvas(page).locator('g.dashboard > g.selected')).toHaveCount(1);
    const group = canvas(page).locator(`g.edge[id="${inside}"]`);
    await expect(group).not.toHaveClass(/\bselected\b/);
    await edge(page, inside).dispatchEvent('click');
    await expect(group).toHaveClass(/\bselected\b/);
  });
});
