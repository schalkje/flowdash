import { test, expect } from '@playwright/test';

const PAGES = [
  '/themes/03_themes-grid.html',
  '/themes/04_themes-grid-adapters-collapsed.html',
  '/themes/05_themes-grid-columns-2rects.html',
  '/themes/06_themes-grid-foundation-explicit.html',
  '/themes/07_themes-grid-lane-2rects.html',
  '/themes/08_themes-grid-mart-explicit.html',
];

/** How many frames have drawn their dashboard, and the state of their inner containers. */
const gridState = (page) =>
  page.evaluate(() => {
    const state = { drawn: 0, collapsed: 0, expanded: 0 };
    for (const iframe of document.querySelectorAll('.card iframe')) {
      const root = iframe.contentWindow?.flowdash?.main?.root;
      if (!iframe.contentDocument?.querySelector('[data-flowdash-ready="true"]')) continue;
      if (typeof root?.getAllNodes !== 'function') continue;
      state.drawn += 1;
      for (const n of root.getAllNodes(false)) {
        if (n && n.isContainer && n !== root) state[n.collapsed ? 'collapsed' : 'expanded'] += 1;
      }
    }
    return state;
  });

/**
 * Waits until all ten frames have drawn their dashboard and the page has
 * expanded every inner container. The page gives up on slow frames after 60 s.
 */
async function expectAllExpanded(page) {
  await expect
    .poll(() => gridState(page), { timeout: 65000 })
    .toMatchObject({ drawn: 10, collapsed: 0 });
}

test.describe('themes-grid pages', () => {
  for (const path of PAGES) {
    test(`${path} renders 10 themed iframes`, async ({ page }) => {
      // 10 iframes per page can stretch teardown past the default 30s budget
      // under parallel worker contention. Triple it.
      test.slow();
      const errors = [];
      page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
      });
      await page.goto(path);
      await page.waitForSelector('.card iframe', { timeout: 15000 });
      // 10 themes are expected (8 visual + 2 high-contrast WCAG AAA).
      const iframeCount = await page.locator('.card iframe').count();
      expect(iframeCount).toBe(10);
      await expectAllExpanded(page);
      // The page expands once more 500 ms after the first time and gives no
      // signal for it. An error in that pass must be seen too.
      await page.waitForTimeout(800);
      expect(errors, `no console errors on ${path}: ${errors.join('\n')}`).toEqual([]);
    });

    test(`${path} clicking a card's fullscreen button overlays it over the grid`, async ({
      page,
    }) => {
      // 10 iframes per page × parallel workers can starve any single card's
      // bootstrap. Triple the default test budget so the button-rebind has
      // headroom even under contention.
      test.slow();
      await page.goto(path);
      await page.waitForSelector('.card iframe', { timeout: 15000 });

      const firstCard = page.locator('.card').first();
      const firstFrame = firstCard.locator('iframe').contentFrame();
      const fsButton = firstFrame.locator('.fullscreen-toggle');

      // Wait for the button to actually exist instead of guessing a fixed delay
      // — the iframe loads d3 + the dashboard + then re-binds this button.
      await expect(fsButton).toBeVisible({ timeout: 30000 });

      // Click it; the parent card should pick up the .card--fullscreen class.
      await fsButton.click();
      await expect(firstCard).toHaveClass(/card--fullscreen/, { timeout: 5000 });

      // Click again to toggle off; the class should drop.
      await fsButton.click();
      await expect(firstCard).not.toHaveClass(/card--fullscreen/, { timeout: 5000 });
    });

    test(`${path} default state has no collapsed inner containers`, async ({ page }) => {
      // 10 iframes (incl. high-contrast) take longer to settle than 8 — give
      // the test triple the default budget so the readiness wait + asserts fit.
      test.slow();
      await page.goto(path);
      await page.waitForSelector('.card iframe', { timeout: 15000 });
      // Datasets without inner containers (e.g. graphData.js, with a single
      // root lane) only have to be drawn.
      await expectAllExpanded(page);
    });
  }

  test('one stalled frame does not hold up the others, and follows the last click', async ({
    page,
  }) => {
    test.slow();
    // Only the frame of the theme "flat" loads this stylesheet, and a frame
    // draws nothing before its stylesheets are in.
    let release;
    const released = new Promise((resolve) => (release = resolve));
    await page.route('**/dashboard/themes/flat/flowdash.css', async (route) => {
      await released;
      await route.continue();
    });

    // The page itself is not "loaded" while a frame stalls. The adapters on
    // this page start collapsed, so they are expanded only if the page does it.
    await page.goto('/themes/04_themes-grid-adapters-collapsed.html', { waitUntil: 'commit' });
    await expect(page.locator('.card iframe')).toHaveCount(10);
    await expect
      .poll(() => gridState(page), { timeout: 30000 })
      .toMatchObject({ drawn: 9, collapsed: 0 });
    expect((await gridState(page)).expanded).toBeGreaterThan(0);

    const toggle = page.locator('#toggle-all');
    await expect(toggle).toHaveText('Collapse all');
    await toggle.click();
    await expect.poll(() => gridState(page)).toMatchObject({ drawn: 9, expanded: 0 });

    release();
    await expect
      .poll(() => gridState(page), { timeout: 30000 })
      .toMatchObject({ drawn: 10, expanded: 0 });
    // The page visits a new frame within 200 ms and again 500 ms later, and
    // gives no signal for it. Neither visit may expand the late frame.
    await page.waitForTimeout(800);
    expect(await gridState(page)).toMatchObject({ drawn: 10, expanded: 0 });
  });
});
