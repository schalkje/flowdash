// A kept text width is not used after a change of theme (#29).
import { test, expect } from '@playwright/test';
import { gotoAndReady } from './helpers/ready.js';

test('a text is measured again after a change of theme in the same turn', async ({ page }) => {
  await gotoAndReady(page, '/themes/02_theme-overview.html');
  // The first switch adds the stylesheets; wait until both themes have loaded
  for (const theme of ['brutalism', 'light']) {
    await page.evaluate((name) => window.flowdashTheme.set(name), theme);
    await page.waitForFunction(
      (name) => document.querySelector(`link[data-flowdash-theme="${name}"]`)?.sheet,
      theme,
    );
  }

  const widths = await page.evaluate(async () => {
    const { getTextWidth } = await import('/dashboard/js/utils.js');
    const text = 'Some label to measure';
    const light = getTextWidth(text);
    window.flowdashTheme.set('brutalism');
    const sameTurn = getTextWidth(text);
    await new Promise((resolve) => setTimeout(resolve));
    return { light, sameTurn, laterTurn: getTextWidth(text) };
  });

  expect(widths.laterTurn).not.toBe(widths.light);
  expect(widths.sameTurn).toBe(widths.laterTurn);
});
