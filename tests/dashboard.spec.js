import { test, expect } from '@playwright/test';
import { boxOf, canvas, nodeById, settled, zoomButton } from './helpers/canvas.js';
import { baselineData, loadDashboard } from './helpers/api-hooks.js';
import { gotoAndReady } from './helpers/ready.js';

const topOf = async (locator) => (await locator.boundingBox()).y;

/** The header of every container on the canvas starts at the top of its container. */
async function expectHeadersOnTop(page) {
  const containers = await canvas(page).locator('g:has(> g.zone-container)').all();
  expect(containers.length).toBeGreaterThan(0);
  for (const container of containers) {
    const shape = container.locator(':scope > g.zone-container > rect.container-shape');
    const header = container.locator(':scope > g.zone-header > rect.header-background');
    expect(Math.abs((await topOf(header)) - (await topOf(shape)))).toBeLessThan(2);
  }
}

test.describe('Headers on the main dashboard page', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAndReady(page, '/dashboard/flowdash-js.html');
    await settled(page);
  });

  test('every header is at the top of its container', async ({ page }) => {
    await expectHeadersOnTop(page);
  });

  test('headers follow their container when another container collapses', async ({ page }) => {
    test.fixme(
      true,
      'Neighbours stay put with outdated pre-rendered data: https://github.com/schalkje/flowdash/issues/39',
    );
    const adapter = nodeById(page, '5');
    const before = await adapter.getAttribute('transform');
    await zoomButton(nodeById(page, '4')).click();
    await expect(nodeById(page, '4')).toHaveClass(/\bcollapsed\b/);
    await expect(adapter).not.toHaveAttribute('transform', before);
    await settled(page);
    await expectHeadersOnTop(page);
  });

  test('the zoom button shows whether the container is collapsed', async ({ page }) => {
    const button = zoomButton(nodeById(page, '4'));
    const expandedIcon = await button.locator('.zoom-icon').textContent();
    await button.click();
    await expect(button.locator('.zoom-icon')).not.toHaveText(expandedIcon);
    await button.click();
    await expect(button.locator('.zoom-icon')).toHaveText(expandedIcon);
  });
});

test.describe('Layout after a collapse', () => {
  for (const type of ['Lane', 'Columns', 'Group', 'Adapter', 'Foundation', 'Mart']) {
    test(`neighbours close the gap when a ${type} collapses`, async ({ page }) => {
      const leaf = (id) => ({ id, label: id, type: 'Node' });
      const children = ['Lane', 'Columns', 'Group'].includes(type) ? [leaf('x'), leaf('y')] : [];
      await loadDashboard(page, {
        ...baselineData(),
        nodes: [
          {
            id: 'root',
            label: 'Root',
            type: 'Lane',
            children: [{ id: 'container', label: type, type, children }, leaf('neighbour')],
          },
        ],
      });
      await settled(page);
      const box = (id) => boxOf(nodeById(page, id));
      const gap = async () => (await box('neighbour')).y - (await box('container')).bottom;
      const [rootBefore, gapBefore] = [await box('root'), await gap()];

      await zoomButton(nodeById(page, 'container')).click();
      await expect(nodeById(page, 'container')).toHaveClass(/\bcollapsed\b/);
      await settled(page);

      expect((await box('root')).height).toBeLessThan(rootBefore.height);
      expect(await gap()).toBeCloseTo(gapBefore, 1);
      await expectHeadersOnTop(page);
    });
  }
});
