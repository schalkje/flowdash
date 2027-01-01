# Browser tests

Playwright tests for the demo pages and the dashboard. The strategy, the other test layers and how CI runs them are in [`docs/testing-strategy.md`](../docs/testing-strategy.md).

## Which spec covers what

| Spec                                                                 | Covers                                                               |
| -------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `rectangular-nodes.spec.js`                                          | Rectangular node: shape, label, status, resize                       |
| `node-types.spec.js`                                                 | Circle and group nodes, and selecting a node                         |
| `adapter-nodes.spec.js`                                              | Adapter node: every arrangement, collapse and expand                 |
| `foundation-nodes.spec.js`                                           | Foundation node: display modes, orientations, collapse and expand    |
| `mart-nodes.spec.js`, `mart-lane.spec.js`                            | Mart node, alone and in a lane                                       |
| `lane-nodes.spec.js`                                                 | Lane: stacking, sizes, label changes, added nodes, collapse, nesting |
| `columns-nodes-comprehensive.spec.js`                                | Columns: the same for a row                                          |
| `edges-demos.spec.js`                                                | Edges: direction, start and end, collapse, selection                 |
| `dashboard.spec.js`                                                  | Headers and zoom buttons, and the layout after a container collapses |
| `dashboard-*.spec.js`, `dynamic-mutations.spec.js`                   | The public API, and starting, refreshing and removing a dashboard    |
| `fold-expand.spec.js`                                                | Collapse and expand in depth, automatic collapse                     |
| `zone-double-click.spec.js`                                          | Double-click zooms to a node                                         |
| `validation-modes.spec.js`, `issue-15-*.spec.js`                     | Validation indicators                                                |
| `themes-grid.spec.js`, `smoke-new-demos.spec.js`, `demo-nav.spec.js` | Themes, demo pages and their navigation                              |
| `prerender-*.spec.js`                                                | Pre-rendered data, and generating it                                 |
| `settings-defaults.spec.js`                                          | The default settings stay apart from those of a dashboard            |
| `minimap-refresh.spec.js`                                            | The minimap and its settings when `setData()` shows new data         |
| `visual-regression.spec.js`                                          | Screenshots, Chromium only                                           |
| `canvas-helper.spec.js`                                              | The helper below                                                     |
| `performance.spec.js`, `perf-*.spec.js`                              | Benchmarks, only with `npm run test:perf`                            |

`_scratch/` holds exploratory specs that no test run includes.

## Running

```bash
npm test                                                     # both browsers
npx playwright test --project=chromium                       # one browser
npx playwright test tests/lane-nodes.spec.js                 # one file
npm run test:single -- "part of a test name"                 # by name
npm run test:ui                                              # interactive
npm run test:adapter | test:foundation | test:lane | test:columns
```

## Writing a test

- **Locate nodes and edges with `canvas(page)` or `nodeById(page, id)`** from [`helpers/canvas.js`](./helpers/canvas.js), never page-wide. The minimap draws a copy of every node, so `page.locator('g.lane')` finds each lane twice.
- **Compare positions with `boxOf(node)`.** The `x` and `y` attributes of a shape are relative to the node itself, so they are the same for every node of one size.
- **Wait with `openDemo()`, `gotoAndReady()` and `settled(page)`** instead of a fixed time. `openDemo()` returns when the first zoom is done and nothing moves any more.
- A collapsed container has no children in the DOM. Expect a count of 0, not hidden children.
- For your own data, use `loadDashboard(page, data)` from [`helpers/api-hooks.js`](./helpers/api-hooks.js).
- A test that fails through a fault in the product gets `test.fixme` with the link of its issue. Do not loosen the test.
