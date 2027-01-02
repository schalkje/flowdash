// The colours of the statuses Unknown and Late, on nodes and on containers.
import { test, expect } from '@playwright/test';
import { settled } from './helpers/canvas.js';
import { baselineData, loadDashboard } from './helpers/api-hooks.js';

const OTHER_THEMES = [
  'brutalism',
  'cyberpunk',
  'flat',
  'glassmorphism',
  'high-contrast-dark',
  'high-contrast-light',
  'neumorphism',
  'retro',
];

const KINDS = ['node', 'rect', 'circle', 'collapsed', 'expanded'];

const nodesWith = (status) => {
  const role = (id, name, state) => ({
    id: `${id}-${name}`,
    label: name,
    type: 'Node',
    role: name,
    state,
  });
  const foundation = (kind) => ({
    id: `${kind}-${status}`,
    label: `${status} ${kind}`,
    type: 'Foundation',
    state: status,
    children: [
      role(`${kind}-${status}`, 'raw', 'Updated'),
      role(`${kind}-${status}`, 'base', status),
    ],
  });
  return [
    { id: `node-${status}`, label: status, type: 'Node', state: status },
    { id: `rect-${status}`, label: status, type: 'rect', state: status },
    { id: `circle-${status}`, label: status, type: 'Circle', state: status },
    foundation('collapsed'),
    foundation('expanded'),
  ];
};

/** Opens a dashboard with Unknown, Late and Delayed nodes in a theme, on top of the base styles or without them. */
async function openInTheme(page, theme, { base = true } = {}) {
  const defaults = baselineData();
  await loadDashboard(page, {
    ...defaults,
    settings: {
      ...defaults.settings,
      toggleCollapseOnStatusChange: false,
      cascadeOnStatusChange: false,
    },
    nodes: [
      {
        id: 'root',
        label: 'Root',
        type: 'Columns',
        children: ['Unknown', 'Late', 'Delayed'].map((status) => ({
          id: `lane-${status}`,
          label: status,
          type: 'Lane',
          children: nodesWith(status),
        })),
      },
    ],
  });
  await settled(page);
  await page.evaluate(() => {
    const { root } = /** @type {any} */ (window).dashboard.main;
    for (const status of ['Unknown', 'Late', 'Delayed']) {
      root.getNode(`collapsed-${status}`).collapsed = true;
      // Without cascading a container does not take its own status from the data.
      root.getNode(`collapsed-${status}`).status = status;
      root.getNode(`expanded-${status}`).status = status;
    }
  });
  await settled(page);
  if (!base) {
    await page.evaluate(() =>
      document.querySelectorAll('link[rel="stylesheet"]').forEach((link) => link.remove()),
    );
  }
  if (theme) await page.addStyleTag({ url: `/dashboard/themes/${theme}/flowdash.css` });
  // A colour that is still changing would be read half way.
  await page.addStyleTag({
    content: '* { transition: none !important; animation: none !important; }',
  });
}

/** What is drawn for a node: its fill, border and label. */
const look = (page, id) =>
  page.evaluate((nodeId) => {
    const node = document.getElementById(nodeId);
    const shape = node.querySelector(
      ':scope > .shape, :scope > .zone-container > .container-shape',
    );
    const label = node.querySelector(':scope > .label, :scope > .zone-header > .header-text');
    const style = getComputedStyle(shape);
    return {
      status: node.getAttribute('status'),
      expanded: node.classList.contains('expanded'),
      fill: style.fill,
      opacity: Number(style.fillOpacity),
      border: style.stroke,
      borderOpacity: Number(style.strokeOpacity),
      pattern: style.strokeDasharray,
      label: getComputedStyle(label).fill,
    };
  }, id);

const isRed = (colour) => {
  const [red, green, blue] = colour.match(/[\d.]+/g).map(Number);
  return red > green + 80 && red > blue + 80;
};

/** The contrast between two colours, as WCAG defines it. */
const contrast = (...colours) => {
  const [light, dark] = colours
    .map((colour) => {
      const [red, green, blue] = colour.match(/[\d.]+/g).map((value) => {
        const part = Number(value) / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    })
    .sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
};

const COLOURS = {
  light: {
    fill: 'rgb(224, 224, 224)',
    expandedOpacity: 0.5,
    unknownBorder: 'rgb(192, 192, 192)',
    late: 'rgb(200, 24, 29)',
  },
  dark: {
    fill: 'rgb(42, 47, 58)',
    expandedOpacity: 0.4,
    unknownBorder: 'rgb(74, 81, 96)',
    late: 'rgb(255, 58, 58)',
  },
};

for (const [theme, colours] of Object.entries(COLOURS)) {
  test(`${theme}: Unknown is a neutral grey`, async ({ page }) => {
    await openInTheme(page, theme);
    for (const kind of KINDS) {
      const expanded = kind === 'expanded';
      const drawn = await look(page, `${kind}-Unknown`);
      expect.soft(drawn, kind).toMatchObject({
        status: 'Unknown',
        fill: colours.fill,
        opacity: expanded ? colours.expandedOpacity : 1,
      });
      // An expanded container keeps the quiet border of the theme.
      if (!expanded) expect.soft(drawn.border, kind).toBe(colours.unknownBorder);
      expect.soft(drawn.label, kind).not.toBe(colours.late);
    }
  });

  test(`${theme}: Late is like Unknown, with a red border and label`, async ({ page }) => {
    await openInTheme(page, theme);
    for (const kind of KINDS) {
      expect.soft(await look(page, `${kind}-Late`), kind).toMatchObject({
        status: 'Late',
        fill: colours.fill,
        opacity: kind === 'expanded' ? colours.expandedOpacity : 1,
        border: colours.late,
        borderOpacity: 1,
        label: colours.late,
      });
    }
  });
}

for (const theme of [...Object.keys(COLOURS), ...OTHER_THEMES]) {
  test(`${theme}: a node in a late container keeps its own label colour`, async ({ page }) => {
    await openInTheme(page, theme);
    const inLate = await look(page, 'expanded-Late-raw');
    expect(inLate.status).toBe('Updated');
    expect(inLate).toEqual(await look(page, 'expanded-Unknown-raw'));
  });
}

for (const theme of [...Object.keys(COLOURS), ...OTHER_THEMES]) {
  test(`${theme}: Late looks the same without the base styles`, async ({ page }) => {
    await openInTheme(page, theme);
    const withBase = [];
    for (const kind of KINDS) withBase.push(await look(page, `${kind}-Late`));
    await openInTheme(page, theme, { base: false });
    for (const [i, kind] of KINDS.entries()) {
      expect.soft(await look(page, `${kind}-Late`), kind).toEqual(withBase[i]);
    }
  });
}

for (const theme of [...Object.keys(COLOURS), ...OTHER_THEMES]) {
  test(`${theme}: the title bar does not hide the border of a collapsed late container`, async ({
    page,
  }) => {
    await openInTheme(page, theme);
    const bar = page.locator('#collapsed-Late > .zone-header > .header-background');
    await expect(bar).toHaveCSS('fill', 'rgba(0, 0, 0, 0)');
    await expect(bar).toHaveCSS('stroke', 'none');

    // Themes name the types in lowercase in their rules for the mouse.
    await page.evaluate(() =>
      document.getElementById('collapsed-Late').classList.add('foundation'),
    );
    await bar.hover({ force: true }); // the title lies over the middle of the bar
    expect(await bar.evaluate((element) => element.matches('.foundation:hover *'))).toBe(true);
    await expect(bar).toHaveCSS('fill', 'rgba(0, 0, 0, 0)');
    await expect(bar).toHaveCSS('stroke', 'none');
  });
}

for (const theme of [...Object.keys(COLOURS), ...OTHER_THEMES]) {
  test(`${theme}: the title of an expanded lane ignores the status`, async ({ page }) => {
    await openInTheme(page, theme);
    const before = await look(page, 'lane-Late');
    await page.evaluate(() => {
      /** @type {any} */ (window).dashboard.main.root.getNode('lane-Late').status = 'Late';
    });
    const after = await look(page, 'lane-Late');
    expect(after.status).toBe('Late');
    expect(after.label).toBe(before.label);
  });
}

for (const theme of [null, ...Object.keys(COLOURS), ...OTHER_THEMES]) {
  test(`${theme ?? 'no theme'}: a selected late node has the border of any selected node`, async ({
    page,
  }) => {
    await openInTheme(page, theme);
    await page.evaluate(() => {
      for (const id of ['rect-Late', 'rect-Delayed', 'circle-Late', 'circle-Delayed']) {
        document.getElementById(id).classList.add('selected');
      }
    });
    for (const kind of ['rect', 'circle']) {
      const late = await look(page, `${kind}-Late`);
      const other = await look(page, `${kind}-Delayed`);
      expect.soft(late.border, kind).toBe(other.border);
    }
  });
}

for (const theme of OTHER_THEMES) {
  test(`${theme}: Late differs from Unknown and Delayed`, async ({ page }) => {
    await openInTheme(page, theme);
    for (const kind of KINDS) {
      const late = await look(page, `${kind}-Late`);
      expect.soft(late.status, kind).toBe('Late');
      for (const colour of [late.border, late.label]) {
        expect.soft(isRed(colour), `${kind}: ${colour} is red`).toBe(true);
      }
      expect.soft(late.borderOpacity, `${kind}: opacity of the border`).toBe(1);
      if (theme.startsWith('high-contrast') && kind !== 'expanded') {
        expect.soft(contrast(late.label, late.fill), `${kind}: contrast`).toBeGreaterThan(7);
      }
      for (const status of ['Unknown', 'Delayed']) {
        const other = await look(page, `${kind}-${status}`);
        expect.soft(late.border, `${kind}: border of ${status}`).not.toBe(other.border);
        expect.soft(late.label, `${kind}: label of ${status}`).not.toBe(other.label);
        if (theme.startsWith('high-contrast')) {
          expect.soft(late.pattern, `${kind}: pattern of ${status}`).not.toBe(other.pattern);
          expect.soft(late.pattern, kind).not.toBe('none');
        }
      }
    }
  });
}

test('a node that becomes late, and is no longer late, is drawn as such', async ({ page }) => {
  await openInTheme(page, 'light');
  const setStatus = (id, status) =>
    page.evaluate(
      ([nodeId, value]) => {
        /** @type {any} */ (window).dashboard.main.root.getNode(nodeId).status = value;
      },
      [id, status],
    );
  for (const kind of ['node', 'rect', 'circle', 'collapsed', 'expanded']) {
    const late = await look(page, `${kind}-Late`);
    const delayed = await look(page, `${kind}-Delayed`);
    await setStatus(`${kind}-Delayed`, 'Late');
    await setStatus(`${kind}-Late`, 'Delayed');
    expect.soft(await look(page, `${kind}-Delayed`), kind).toEqual(late);
    expect.soft(await look(page, `${kind}-Late`), kind).toEqual(delayed);
  }
});

test('the status dot of a lane shows that it is late, and not any more after that', async ({
  page,
}) => {
  await openInTheme(page, 'light');
  const dot = page.locator('#lane-Late > .zone-header > .status-indicator');
  const change = (status) =>
    page.evaluate((value) => {
      /** @type {any} */ (window).dashboard.main.root.getNode('lane-Late').status = value;
    }, status);
  await change('Ready');
  const ready = await dot.evaluate((element) => getComputedStyle(element).fill);
  expect(ready).not.toBe(COLOURS.light.late);
  await change('Late');
  await expect(dot).toHaveCSS('fill', COLOURS.light.late);
  await change('Ready');
  await expect(dot).toHaveCSS('fill', ready);
});

test('the buttons of the status demo change the status', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/14_status/01_basic/basic.html');
  const node = page.locator('#graph [id="load"]');
  await expect(node).toBeVisible();
  await page.locator('button[data-target="load"][data-status="Late"]').click();
  await expect(node).toHaveAttribute('status', 'Late');
  await page.locator('#randomBtn').click();
  expect(errors).toEqual([]);
});
