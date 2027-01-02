// Text widths are kept only while a dashboard is built (#29).
import { test, expect } from '@playwright/test';
import { FIXTURE_URL } from './helpers/api-hooks.js';

test.beforeEach(async ({ page }) => {
  await page.goto(FIXTURE_URL);
  await page.waitForFunction(() => typeof window.buildDashboard === 'function');
});

test('a text is measured again after a change of font in the same turn', async ({ page }) => {
  const widths = await page.evaluate(async () => {
    const { getTextWidth } = await import('/dashboard/js/utils.js');
    const style = document.head.appendChild(document.createElement('style'));
    const measure = (size) => {
      style.textContent = `text { font-size: ${size}px !important; }`;
      return getTextWidth('Some label to measure');
    };
    return [measure(10), measure(20)];
  });

  expect(widths[1]).toBeGreaterThan(widths[0] * 1.5);
});

test('a text that many nodes have is measured once for a dashboard', async ({ page }) => {
  const measured = await page.evaluate(async () => {
    let count = 0;
    const original = SVGGraphicsElement.prototype.getBBox;
    SVGGraphicsElement.prototype.getBBox = function (...args) {
      if (this.parentNode?.matches?.('.temp-svg') && this.textContent === 'Same') count++;
      return original.apply(this, args);
    };
    const children = Array.from({ length: 20 }, (_, i) => ({
      id: `n${i}`,
      label: 'Same',
      type: 'Node',
    }));
    await window.buildDashboard({
      settings: { toggleCollapseOnStatusChange: false },
      nodes: [{ id: 'lane', label: 'Lane', type: 'Lane', children }],
      edges: [],
    });
    return count;
  });

  expect(measured).toBe(1);
});
