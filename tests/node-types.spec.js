// Node types without a spec of their own: circle and group. The other types
// are covered by rectangular-, adapter-, foundation-, mart-, lane- and
// columns-nodes*.spec.js.
import { test, expect } from '@playwright/test';
import { boxOf, expectInside, nodeById, openDemo, settled, zoomButton } from './helpers/canvas.js';
import { baselineData, loadDashboard } from './helpers/api-hooks.js';

test.describe('Circle nodes', () => {
  test.beforeEach(async ({ page }) => {
    await openDemo(page, '/03_circleNodes/01_basic/basic.html');
  });

  test('is a circle as wide as the node, with a label', async ({ page }) => {
    const node = nodeById(page, 'node1');
    await expect(node.locator('circle.shape')).toBeVisible();
    await expect(node.locator('text')).toHaveText('circle Node');
    const width = await page.evaluate(
      () => /** @type {any} */ (window).flowdash.main.root.getNode('node1').data.width,
    );
    const box = await boxOf(node);
    expect(box.width).toBeCloseTo(width, 1);
    expect(box.height).toBeCloseTo(width, 1);
  });

  test('the label is centred on the circle', async ({ page }) => {
    test.fixme(
      true,
      'The label starts at the centre: https://github.com/schalkje/flowdash/issues/38',
    );
    const node = nodeById(page, 'node1');
    const shape = await node.locator('circle.shape').boundingBox();
    const label = await node.locator('text').boundingBox();
    expect(Math.abs(label.x + label.width / 2 - (shape.x + shape.width / 2))).toBeLessThan(2);
  });
});

test.describe('Group nodes', () => {
  const groupData = () => ({
    ...baselineData(),
    nodes: [
      {
        id: 'group',
        label: 'Group',
        type: 'Group',
        children: [
          { id: 'a', label: 'A', type: 'Node' },
          { id: 'b', label: 'B', type: 'Node' },
          { id: 'c', label: 'C', type: 'Node' },
        ],
      },
    ],
    edges: [{ source: 'a', target: 'b' }],
  });

  test('surrounds its children and the edge between them', async ({ page }) => {
    await loadDashboard(page, groupData());
    await settled(page);
    const group = await boxOf(nodeById(page, 'group'));
    for (const id of ['a', 'b', 'c']) {
      await expect(nodeById(page, id)).toBeVisible();
      expectInside(await boxOf(nodeById(page, id)), group);
    }
    await expect(page.locator('#graph g.edge > path.path')).toHaveCount(1);
  });

  test('collapses to its header and expands again', async ({ page }) => {
    await loadDashboard(page, groupData());
    await settled(page);
    const group = nodeById(page, 'group');
    const before = await boxOf(group);

    await zoomButton(group).click();
    await expect(nodeById(page, 'a')).toHaveCount(0);
    await settled(page);
    expect((await boxOf(group)).height).toBeLessThan(before.height);

    await zoomButton(group).click();
    await expect(nodeById(page, 'a')).toBeVisible();
    await settled(page);
    expect((await boxOf(group)).height).toBeCloseTo(before.height, 1);
  });
});

test.describe('Selection', () => {
  test('clicking a node selects only that node', async ({ page }) => {
    await loadDashboard(page, baselineData());
    await nodeById(page, 'leaf-a1').click();
    await expect(nodeById(page, 'leaf-a1')).toHaveClass(/\bselected\b/);
    await nodeById(page, 'leaf-b1').click();
    await expect(nodeById(page, 'leaf-b1')).toHaveClass(/\bselected\b/);
    await expect(nodeById(page, 'leaf-a1')).not.toHaveClass(/\bselected\b/);
  });

  test('a selected node with status Unknown has the selection border', async ({ page }) => {
    test.fixme(true, 'The status border wins: https://github.com/schalkje/flowdash/issues/37');
    await openDemo(page, '/04_laneNodes/01_simple-tests/01_default-mode/default-mode.html');
    const stroke = (id) =>
      nodeById(page, id)
        .locator('rect.shape')
        .evaluate((e) => getComputedStyle(e).stroke);
    await nodeById(page, 'rect1').click();
    await expect(nodeById(page, 'rect1')).toHaveClass(/\bselected\b/);
    await expect.poll(() => stroke('rect1')).not.toBe(await stroke('rect2'));
  });
});
