// The border of a selected node, in every theme and with every status.
import { test, expect } from '@playwright/test';
import { nodeById, settled } from './helpers/canvas.js';
import { baselineData, loadDashboard } from './helpers/api-hooks.js';

const STATUSES = [
  'Undetermined',
  'Unknown',
  'Ready',
  'Updating',
  'Updated',
  'Skipped',
  'Delayed',
  'Warning',
  'Error',
  'Disabled',
];
const THEMES = [
  'brutalism',
  'cyberpunk',
  'dark',
  'flat',
  'glassmorphism',
  'light',
  'neumorphism',
  'retro',
];
const HIGH_CONTRAST_THEMES = ['high-contrast-dark', 'high-contrast-light'];

// The smallest distance between two border colours, in RGB, at which they are
// easy to tell apart. Two nearly equal blues are about 40 apart.
const CLEAR_DISTANCE = 80;

const data = () => ({
  ...baselineData(),
  nodes: [
    {
      id: 'lane',
      label: 'Lane',
      type: 'Lane',
      children: [
        { id: 'rect', label: 'Rect', type: 'Node' },
        { id: 'circle', label: 'Circle', type: 'Circle' },
      ],
    },
  ],
});

/** Opens a dashboard in a theme, on top of the base styles or without them. */
async function openInTheme(page, theme, { base }) {
  await loadDashboard(page, data());
  await settled(page);
  if (!base) {
    await page.evaluate(() =>
      document.querySelectorAll('link[rel="stylesheet"]').forEach((link) => link.remove()),
    );
  }
  await page.addStyleTag({ url: `/dashboard/themes/${theme}/flowdash.css` });
  // A colour that is still changing would be read half way.
  await page.addStyleTag({
    content: '* { transition: none !important; animation: none !important; }',
  });
}

/**
 * The border of the shape of node `id`, for each status, before and after
 * node `selectId` is selected.
 */
async function borders(page, id, selectId = id) {
  const shape = nodeById(page, id).locator(':scope > .shape');
  await expect(shape).toHaveCount(1);
  return shape.evaluate(
    (element, { statuses, target }) => {
      const node = /** @type {any} */ (window).dashboard.main.root.getNode(target);
      const read = () => {
        const { stroke, strokeWidth } = getComputedStyle(element);
        return { stroke, width: strokeWidth };
      };
      return statuses.map((status) => {
        element.setAttribute('status', status);
        element.parentElement.setAttribute('status', status);
        node.selected = false;
        const before = read();
        node.selected = true;
        const after = read();
        node.selected = false;
        return { status, before, after };
      });
    },
    { statuses: STATUSES, target: selectId },
  );
}

/** Distance between two computed colours. No border at all differs from any. */
function distance(a, b) {
  if (a === b) return 0;
  if (a === 'none' || b === 'none') return Infinity;
  const [p, q] = [a, b].map((c) =>
    c
      .match(/[\d.]+/g)
      .slice(0, 3)
      .map(Number),
  );
  return Math.hypot(...p.map((value, i) => value - q[i]));
}

for (const base of [true, false]) {
  test.describe(base ? 'On top of the base styles' : 'Theme alone', () => {
    for (const theme of THEMES) {
      test(`${theme}: a selected node has a border colour of its own`, async ({ page }) => {
        await openInTheme(page, theme, { base });
        for (const id of ['rect', 'circle']) {
          for (const { status, before, after } of await borders(page, id)) {
            expect
              .soft(
                distance(before.stroke, after.stroke),
                `${id}, ${status}: ${before.stroke} and selected ${after.stroke}`,
              )
              .toBeGreaterThan(CLEAR_DISTANCE);
          }
        }
      });

      test(`${theme}: selecting a container leaves the nodes inside as they were`, async ({
        page,
      }) => {
        await openInTheme(page, theme, { base });
        for (const id of ['rect', 'circle']) {
          for (const { status, before, after } of await borders(page, id, 'lane')) {
            expect.soft(after, `${id}, ${status}`).toEqual(before);
          }
        }
      });
    }

    for (const theme of HIGH_CONTRAST_THEMES) {
      test(`${theme}: a selected node has another border`, async ({ page }) => {
        await openInTheme(page, theme, { base });
        for (const id of ['rect', 'circle']) {
          for (const { status, before, after } of await borders(page, id)) {
            expect.soft(after, `${id}, ${status}`).not.toEqual(before);
          }
        }
      });
    }
  });
}
