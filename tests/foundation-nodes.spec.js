import { test, expect } from '@playwright/test';
import {
  boxOf,
  canvas,
  expectInside,
  nodeById,
  openDemo,
  settled,
  zoomButton,
} from './helpers/canvas.js';

test.describe('Foundation Node Tests', () => {
  for (const [mode, path, id, labels] of [
    [
      'full',
      '/07_foundationNodes/01_simple-tests/01_full-mode/full-mode.html',
      'foundation-full-1',
      null,
    ],
    [
      'role',
      '/07_foundationNodes/01_simple-tests/02_role-mode/role-mode.html',
      'foundation-role-1',
      ['raw', 'base'],
    ],
  ]) {
    test.describe(`Display mode ${mode}`, () => {
      test.beforeEach(async ({ page }) => {
        await openDemo(page, path);
      });

      test('has a raw and a base node inside it, joined by an edge', async ({ page }) => {
        const foundation = nodeById(page, id);
        await expect(canvas(page).locator('g.foundation')).toHaveCount(1);
        await expect(foundation.locator('text.header-text')).not.toBeEmpty();
        await expect(foundation.locator('g.edge > path.path')).toHaveCount(1);

        const outer = await boxOf(foundation);
        const raw = await boxOf(nodeById(page, `raw_${id}`));
        const base = await boxOf(nodeById(page, `base_${id}`));
        expectInside(raw, outer);
        expectInside(base, outer);
        expect(base.x).toBeGreaterThan(raw.right);
        expect(base.centerY).toBeCloseTo(raw.centerY, 1);
      });

      test('labels both nodes', async ({ page }) => {
        const texts = await Promise.all(
          ['raw', 'base'].map((role) =>
            nodeById(page, `${role}_${id}`).locator('text').first().textContent(),
          ),
        );
        for (const text of texts) expect(text.trim()).not.toBe('');
        if (labels) expect(texts.map((t) => t.trim().toLowerCase())).toEqual(labels);
      });

      test('collapses to its header and expands again', async ({ page }) => {
        const foundation = nodeById(page, id);
        const before = await boxOf(foundation);
        await zoomButton(foundation).click();
        await expect(foundation.locator('g.node')).toHaveCount(0);
        await settled(page);
        expect((await boxOf(foundation)).height).toBeLessThan(before.height);
        await zoomButton(foundation).click();
        await expect(foundation.locator('g.node')).toHaveCount(2);
        await settled(page);
        expect((await boxOf(foundation)).height).toBeCloseTo(before.height, 1);
      });
    });
  }

  test.describe('Orientation Modes', () => {
    const scenarios = [
      {
        name: 'Horizontal',
        path: '/07_foundationNodes/01_simple-tests/03_orientations/horizontal.html',
        orientation: 'horizontal',
      },
      {
        name: 'Horizontal Line',
        path: '/07_foundationNodes/01_simple-tests/03_orientations/horizontal_line.html',
        orientation: 'horizontal_line',
      },
      {
        name: 'Vertical',
        path: '/07_foundationNodes/01_simple-tests/03_orientations/vertical.html',
        orientation: 'vertical',
      },
      {
        name: 'Rotate 90',
        path: '/07_foundationNodes/01_simple-tests/03_orientations/rotate90.html',
        orientation: 'rotate90',
      },
      {
        name: 'Rotate 270',
        path: '/07_foundationNodes/01_simple-tests/03_orientations/rotate270.html',
        orientation: 'rotate270',
      },
    ];

    for (const s of scenarios) {
      test(`layout: ${s.name}`, async ({ page }) => {
        await openDemo(page, s.path);

        // Extract role positions from the zone-based inner container
        const roles = await page.evaluate(() => {
          const foundationEl = document.querySelector('#graph g.foundation');
          if (!foundationEl) return null;
          const nodes = foundationEl.querySelectorAll('g.node');
          const map = {};
          nodes.forEach((n) => {
            const inst = n.__node;
            if (inst?.data?.role) {
              map[inst.data.role] = {
                x: inst.x,
                y: inst.y,
                width: inst.data.width,
                height: inst.data.height,
              };
            }
          });
          return map;
        });
        expect(roles).toBeTruthy();
        expect(roles.raw).toBeTruthy();
        expect(roles.base).toBeTruthy();

        // Orientation-specific assertions
        if (s.orientation === 'horizontal' || s.orientation === 'horizontal_line') {
          expect(roles.base.x).toBeGreaterThan(roles.raw.x);
          expect(Math.abs(roles.base.y - roles.raw.y)).toBeLessThan(2);
        } else if (s.orientation === 'vertical' || s.orientation === 'rotate90') {
          expect(roles.base.y).toBeGreaterThan(roles.raw.y);
          expect(Math.abs(roles.base.x - roles.raw.x)).toBeLessThan(2);
        } else if (s.orientation === 'rotate270') {
          // Base above raw
          expect(roles.base.y).toBeLessThan(roles.raw.y);
          expect(Math.abs(roles.base.x - roles.raw.x)).toBeLessThan(2);
        }
      });
    }
  });
});
