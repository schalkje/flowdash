import { test, expect } from '@playwright/test';
import {
  boxOf,
  boxesOf,
  canvas,
  expectInside,
  nodeById,
  openDemo,
  settled,
  zoomButton,
} from './helpers/canvas.js';

const SIMPLE = '/04_laneNodes/01_simple-tests';
const NESTED = '/04_laneNodes/02_nested-tests';

const HEADER = 10;
const MARGIN = 8;

const lanes = (page) => canvas(page).locator('g.lane');
const rects = (page) => canvas(page).locator('g.rect');

/** Compares [width, height] pairs. Browsers may return 119.99999999999999 for 120. */
function expectSameSizes(actual, expected) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach(([width, height], i) => {
    expect(width).toBeCloseTo(expected[i][0], 2);
    expect(height).toBeCloseTo(expected[i][1], 2);
  });
}

/** Children from top to bottom, `spacing` apart, on the vertical axis of the lane. */
function expectStacked(children, lane, spacing = 10) {
  for (const child of children) {
    expect(child.centerX).toBeCloseTo(lane.centerX, 1);
    expectInside(child, lane, HEADER);
  }
  for (let i = 1; i < children.length; i++) {
    expect(children[i].y - children[i - 1].bottom).toBeCloseTo(spacing, 1);
  }
}

test.describe('Lane nodes', () => {
  test('an empty lane is a header and its margins', async ({ page }) => {
    await openDemo(page, '/04_laneNodes/01_basic/basic.html');

    await expect(lanes(page)).toHaveCount(1);
    await expect(rects(page)).toHaveCount(0);
    await expect(lanes(page).locator('g.zone-header > text.header-text')).toBeVisible();
    expect((await boxOf(lanes(page))).height).toBeCloseTo(HEADER + 2 * MARGIN, 1);
  });

  test('children are stacked, centred and inside the lane', async ({ page }) => {
    await openDemo(page, `${SIMPLE}/01_default-mode/default-mode.html`);

    await expect(rects(page)).toHaveCount(3);
    for (const child of await rects(page).all()) {
      await expect(child.locator('rect')).toBeVisible();
      await expect(child.locator('text')).toBeVisible();
    }

    const lane = await boxOf(lanes(page));
    const children = await boxesOf(rects(page));
    expectStacked(children, lane);
    // The lane is exactly as large as its content, margins and header.
    expect(lane.width).toBeCloseTo(Math.max(...children.map((c) => c.width)) + 2 * MARGIN, 1);
    expect(lane.height).toBeCloseTo(children[2].bottom - children[0].y + HEADER + 2 * MARGIN, 1);
  });

  test('the zoom button collapses a lane and expands it again', async ({ page }) => {
    await openDemo(page, `${SIMPLE}/01_default-mode/default-mode.html`);
    const lane = lanes(page);
    const before = await boxOf(lane);

    await zoomButton(lane).click();
    await expect(lane).toHaveClass(/\bcollapsed\b/);
    await expect(rects(page)).toHaveCount(0);
    await settled(page);
    expect((await boxOf(lane)).height).toBeCloseTo(HEADER, 1);

    await zoomButton(lane).click();
    await expect(lane).toHaveClass(/\bexpanded\b/);
    await expect(rects(page)).toHaveCount(3);
    await settled(page);
    const after = await boxOf(lane);
    expect(after.width).toBeCloseTo(before.width, 1);
    expect(after.height).toBeCloseTo(before.height, 1);
    expectStacked(await boxesOf(rects(page)), after);
  });

  test('a lane that starts collapsed shows its children once expanded', async ({ page }) => {
    await openDemo(page, `${SIMPLE}/02_collapsed-mode/collapsed-mode.html`);
    const lane = lanes(page);

    await expect(lane).toHaveClass(/\bcollapsed\b/);
    await expect(rects(page)).toHaveCount(0);

    await zoomButton(lane).click();
    await expect(rects(page)).toHaveCount(3);
    await settled(page);
    expectStacked(await boxesOf(rects(page)), await boxOf(lane));
  });

  test('auto-size children follow the length of their label', async ({ page }) => {
    await openDemo(page, `${SIMPLE}/03_auto-size-labels/auto-size-labels.html`);
    const labels = () => rects(page).locator('text').allTextContents();
    const widths = async () => (await boxesOf(rects(page))).map((b) => b.width);

    const [short, medium, long] = await widths();
    expect(medium).toBeGreaterThan(short);
    expect(long).toBeGreaterThan(medium);

    const before = await labels();
    await page.locator('#toggleLabelsBtn').click();
    await expect.poll(labels).not.toEqual(before);
    await settled(page);

    const after = await widths();
    expect(after[2]).toBeGreaterThan(long); // the new third label is longer
    expect(after[2]).toBeGreaterThan(after[1]);
    expect(after[1]).toBeGreaterThan(after[0]);
    for (const child of await boxesOf(rects(page))) {
      expectInside(child, await boxOf(lanes(page)), HEADER);
    }
  });

  test('fixed-size children keep their size when labels change', async ({ page }) => {
    await openDemo(page, `${SIMPLE}/04_fixed-size-labels/fixed-size-labels.html`);
    const labels = () => rects(page).locator('text').allTextContents();
    const sizes = async () => (await boxesOf(rects(page))).map((b) => [b.width, b.height]);

    const before = await sizes();
    expect(before).toHaveLength(3);
    expectSameSizes(before, [before[0], before[0], before[0]]);

    const oldLabels = await labels();
    await page.locator('#toggleLabelsBtn').click();
    await expect.poll(labels).not.toEqual(oldLabels);
    await settled(page);
    expectSameSizes(await sizes(), before);
  });

  test('added nodes join the stack and the lane grows', async ({ page }) => {
    await openDemo(page, `${SIMPLE}/05_dynamic-addition/dynamic-addition.html`);
    await expect(rects(page)).toHaveCount(1);
    let height = (await boxOf(lanes(page))).height;

    for (let count = 2; count <= 4; count++) {
      await page.locator('#addNodeBtn').click();
      await expect(rects(page)).toHaveCount(count);
      await expect(rects(page).last().locator('text')).toHaveText(`Step ${count}`);
      await settled(page);

      const lane = await boxOf(lanes(page));
      expect(lane.height).toBeGreaterThan(height);
      height = lane.height;
      expectStacked(await boxesOf(rects(page)), lane);
    }
  });
});

test.describe('Nested lanes', () => {
  test('two sub-lanes are stacked in the main lane', async ({ page }) => {
    await openDemo(page, `${NESTED}/07_nested-lanes/nested-lanes.html`);
    await expect(lanes(page)).toHaveCount(3);
    await expect(rects(page)).toHaveCount(6);

    const [main, ...subLanes] = await boxesOf(lanes(page));
    expectStacked(subLanes, main);
    for (const lane of await lanes(page).all()) {
      await expect(zoomButton(lane)).toHaveCount(1);
    }
  });

  test('a collapsed sub-lane has no children on the canvas', async ({ page }) => {
    await openDemo(page, `${NESTED}/08_nested-collapsed/nested-collapsed.html`);
    await expect(lanes(page)).toHaveCount(3);
    await expect(nodeById(page, 'subLane1').locator('g.rect')).toHaveCount(3);
    await expect(nodeById(page, 'subLane2').locator('g.rect')).toHaveCount(0);
  });

  test('collapsing and expanding the main lane restores both sub-lanes', async ({ page }) => {
    await openDemo(page, `${NESTED}/08_nested-collapsed/nested-collapsed.html`);
    const main = nodeById(page, 'mainLane');
    const sub1 = nodeById(page, 'subLane1');
    const sub2 = nodeById(page, 'subLane2');

    await zoomButton(main).click();
    await expect(sub1).toHaveCount(0);
    await expect(sub2).toHaveCount(0);

    await zoomButton(main).click();
    await expect(sub1.locator('g.rect')).toHaveCount(3);
    await expect(sub2).toHaveClass(/\bcollapsed\b/);
    await settled(page);

    expectStacked(await boxesOf(sub1.locator('g.rect')), await boxOf(sub1));
    expectStacked([await boxOf(sub1), await boxOf(sub2)], await boxOf(main));
  });

  test('three levels: every lane lies inside its parent', async ({ page }) => {
    await openDemo(page, `${NESTED}/09_deep-nesting/deep-nesting.html`);
    await expect(lanes(page)).toHaveCount(6);
    await expect(rects(page)).toHaveCount(5);

    const expectChildrenInside = async (parentId, childIds) => {
      const parent = await boxOf(nodeById(page, parentId));
      for (const id of childIds) expectInside(await boxOf(nodeById(page, id)), parent, HEADER);
    };
    await expectChildrenInside('level1Lane', ['level2Lane1', 'level2Lane2']);
    await expectChildrenInside('level2Lane1', ['level3Lane1', 'level3Lane2']);
    await expectChildrenInside('level2Lane2', ['level3Lane3']);
    await expectChildrenInside('level3Lane1', ['rectA1_1', 'rectA1_2']);
  });
});
