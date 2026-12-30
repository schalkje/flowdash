import { test, expect } from '@playwright/test';
import { boxOf, nodeById, openDemo, settled } from './helpers/canvas.js';

const callNode = (page, fn, arg) =>
  page.evaluate(
    ([source, value]) => {
      const node = /** @type {any} */ (window).flowdash.main.root.getNode('node1');
      return new Function('node', 'value', source)(node, value);
    },
    [fn, arg],
  );

test.describe('Rectangular nodes', () => {
  test.beforeEach(async ({ page }) => {
    await openDemo(page, '/02_rectangularNodes/01_basic/basic.html');
  });

  test('is one rectangle with a label in its middle and no container zones', async ({ page }) => {
    const node = nodeById(page, 'node1');
    await expect(node.locator('rect.shape')).toHaveCount(1);
    await expect(node.locator('rect.shape')).toBeVisible();
    await expect(node.locator('text')).toHaveText('rect Node');
    await expect(node.locator('[class*="zone-"]')).toHaveCount(0);

    const shape = await node.locator('rect.shape').boundingBox();
    const label = await node.locator('text').boundingBox();
    expect(Math.abs(label.x + label.width / 2 - (shape.x + shape.width / 2))).toBeLessThan(2);
    expect(label.width).toBeLessThan(shape.width);
  });

  test('a new status changes the status and the colour of the shape', async ({ page }) => {
    const shape = nodeById(page, 'node1').locator('rect.shape');
    const fill = () => shape.evaluate((e) => getComputedStyle(e).fill);
    await callNode(page, 'node.status = value', 'Ready');
    await expect(shape).toHaveAttribute('status', 'Ready');
    const ready = await fill();
    await callNode(page, 'node.status = value', 'Error');
    await expect(shape).toHaveAttribute('status', 'Error');
    await expect.poll(fill).not.toBe(ready);
  });

  test('resize() keeps the rectangle around its own centre', async ({ page }) => {
    await callNode(page, 'node.resize(value)', { width: 200, height: 40 });
    const shape = nodeById(page, 'node1').locator('rect.shape');
    await expect(shape).toHaveAttribute('width', '200');
    await settled(page);
    const box = await boxOf(nodeById(page, 'node1'));
    expect(box.width).toBeCloseTo(200, 1);
    expect(box.height).toBeCloseTo(40, 1);
    expect(box.centerX).toBeCloseTo(0, 1);
    expect(box.centerY).toBeCloseTo(0, 1);
  });

  test('redrawText() sets a new label and width', async ({ page }) => {
    const label = 'This is a very long text label that should be handled properly';
    await callNode(page, 'node.redrawText(value, 500)', label);
    const node = nodeById(page, 'node1');
    await expect(node.locator('text')).toHaveText(label);
    await settled(page);
    const shape = await node.locator('rect.shape').boundingBox();
    const text = await node.locator('text').boundingBox();
    expect(text.width).toBeLessThanOrEqual(shape.width);
  });
});
