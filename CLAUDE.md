# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repo layout

This repo is a vanilla-JS / D3.js codebase served as static files. There are **two npm projects**:

- **Root** (`/package.json`) — hosts the Playwright test suite that drives the demo pages and the dashboard via a static HTTP server.
- **Dashboard** (`/dashboard/package.json`) — the production library; webpack-bundled, externalises `d3`. This is the actual product. Version bumps are explicit (`npm version <bump>` per release) — `npm run build` does **not** modify `package.json`.

The numbered top-level folders (`01_basicNodes/` … `11_dashboard/`), `d3_basics/`, and `experiments/` are standalone HTML demos used both for incremental learning and as test fixtures. They are not built — Playwright loads them directly from the static server.

## Common commands

All demos and tests are served from the **repo root** over plain HTTP on port 8000:

```bash
python -m http.server 8000        # serves repo root; required for tests and for browsing demos
```

`run.ps1` is just a one-liner shortcut for the above.

### Tests (Playwright, from repo root)

`playwright.config.cjs` autostarts `python -m http.server 8000` if it isn't already running, and runs against both Chromium and WebKit.

```bash
npm test                                            # full suite
npm run test:adapter | test:foundation | test:lane  # per-node-type subsets
npm run test:single -- "test name fragment"         # run a single test by name (uses --grep)
npm run test:ui                                     # Playwright UI mode (interactive)
npm run test:headed                                 # see the browser
npx playwright test tests/<file>.spec.js            # one spec file
npx playwright test tests/<file>.spec.js --project=chromium   # single browser
```

### Dashboard build (from `/dashboard`)

```bash
cd dashboard
npm install
npm start            # webpack-dev-server with hot reload
npm run build        # production bundle to dashboard/dist/flowdash.min.js (does NOT bump version)
npm run build:analyze  # opens webpack-bundle-analyzer on 127.0.0.1:8888
```

`npm run build` is idempotent — it does not bump the version. Releases set the version explicitly via `npm version <bump>` from `/dashboard/`; the build then embeds it in the bundle banner via webpack's `BannerPlugin`.

### Distribution scripts (PowerShell, optional)

- `scripts/distribute.ps1` — runs the dashboard build, then copies CSS + bundle to a dist root.
- `scripts/copy-flowdash-css.ps1` — copies `dashboard/flowdash.css` and all theme CSS into a dist tree.
- `scripts/validate-dashboard-json.ps1` — JSON schema check on dashboard data files.
- `scripts/add-node-ids.ps1` — adds missing IDs to nodes in dashboard JSON.

## Architecture

The dashboard product lives in `dashboard/js/`. It's a modular ES-module library with a single public entry point: **`dashboard/js/index.js`** re-exports `dashboard.js` and `data.js`, and (in browser contexts) attaches the API to `window.flowDashboard`. Webpack externalises D3 — consumers must provide `d3` globally.

### Core controller

- **`Dashboard`** (`dashboard.js`) is the orchestrator. Construct with a data object, then call init. Use `createAndInitDashboard(data, "#selector")` for the common case.
- Data shape: `{ settings, nodes, edges }`. Settings are deep-merged with defaults via `ConfigManager` — see `dashboard/documentation/settings.md` for the full schema.

### Node system (inheritance hierarchy)

```
BaseNode
├── BaseContainerNode
│   ├── LaneNode         (vertical stack)
│   ├── ColumnsNode      (horizontal row)
│   ├── AdapterNode      (5 arrangements, role-based)
│   ├── FoundationNode   (raw/base, role-based)
│   ├── MartNode         (load/report, role-based)
│   ├── GroupNode        (force-directed bounding box)
│   └── EdgeDemoNode
├── RectangularNode
└── CircleNode
```

Node creation goes through the factory in `node.js`, which dispatches via `nodeRegistry.js`. New node types must register there.

### Zone system

Every container node delegates layout to a `ZoneManager` (`js/zones/`) composed of `ContainerZone` / `HeaderZone` / `MarginZone` (top/right/bottom/left) / `InnerContainerZone`. Children live inside the inner container zone. Each zone has its own coordinate system; do not assume children are positioned in container-local coords — go through the zone API.

### Edges, simulation, interaction

- **Edges** — `edge.js` factory + `edgeBase.js`; path math in `utilPath.js`; arrow markers in `markers.js`.
- **Simulation** — `simulation.js` runs the force layout, with custom forces in `forceBoundary.js` (keep nodes inside parent) and `forceRectCollide.js` (rectangle collision instead of D3's circle default).
- **Interaction managers** — `eventManager.js`, `zoomManager.js` (with `buttonZoom.js`), `geometryManager.js`, `layoutManager.js`, `themeManager.js`, `statusManager.js`, `loadingOverlay.js`, `minimap.js`. Each is single-responsibility and owned by the `Dashboard`.
- **Selection model** — single click selects exclusively; double-click computes a _Selection Neighborhood_ (using `settings.selector.incomming`/`outgoing` traversal depths) and zooms to its bounding box. Override via `dashboard.main.root.onClick` / `onDblClick` after init.

### Status system

Defined in `nodeBase.js` as `NodeStatus`: `UNDETERMINED`, `UNKNOWN`, `READY`, `UPDATING`, `DELAYED`, `ERROR`, `UPDATED`, `SKIPPED`, `WARNING`, `DISABLED`. Status changes can cascade and trigger auto-collapse, gated by `settings.toggleCollapseOnStatusChange` and `settings.cascadeOnStatusChange`. See `dashboard/documentation/state.md` for the transition diagram.

### Pre-render fast path

For large dashboards (800+ nodes), `dashboard/prerender/prerender-generator.html` produces a `*.prerender.json` with baked-in positions/sizes/edge paths. On load, if pre-render data exists **and** the settings flag is on, the initial layout pass is skipped. Crucially, pre-render data is **single-use**: it's wiped from memory after the first paint, and all subsequent operations (collapse, expand, relayout) behave identically to a non-pre-rendered dashboard. Don't add code paths that read pre-render data after init.

### Themes

CSS-only themes under `dashboard/themes/<name>/` (brutalism, cyberpunk, dark, flat, glassmorphism, light, neumorphism, retro). Switching is via stylesheet swap; no JS changes needed. `themes.css` is the aggregator.

## Where the docs live

The richest architectural docs are inside `dashboard/documentation/` — they go far beyond this file:

- `implementation.md`, `implementation-nodes.md`, `implementation-edges.md`, `implementation-simulation.md`, `implementation-dashboard.md`, `implementation-utils.md` — per-subsystem deep dives.
- `settings.md` — full settings schema with types, ranges, defaults.
- `zone-system.md` — zone layout architecture.
- `state.md` — node status state machine.
- `pre-render.md`, `PRERENDER_USAGE.md`, `ENHANCED_PRERENDER_SUMMARY.md` — pre-render pipeline.
- `auto-collapse-specification.md`, `auto-zoom-behavior.md`, `overlay.md`, `minimap.md`, `dashboard.md` — feature specs.

Read the relevant doc before changing a subsystem; many constraints (e.g. pre-render single-use, zone coordinate isolation) are easy to violate without realizing.

## Test conventions

- Tests live in `tests/*.spec.js` and load demo HTML via `baseURL: http://localhost:8000` — paths are repo-relative (e.g. `/06_adapterNodes/01_single/01_single.html`, `/dashboard/flowdash-bundle.html`).
- Test data is read from `dashboard/data/*.json`; `tests/test-data-generator.js` builds synthetic fixtures.
- Failure artifacts: screenshots `only-on-failure`, video `retain-on-failure`, trace `on-first-retry`. HTML reporter output goes under `playwright-report/`.
- Tests run `fullyParallel`; on CI, `forbidOnly` is enforced and retries=2.

## Testing

Run from the repository root. `/gimli:test` reads the first backticked text of each bullet here as a command, so keep other bullets out of this section.

- `npm --prefix dashboard run test:coverage` — Vitest unit tests (`dashboard/tests-unit/`) with coverage.
- `npx playwright test --project=chromium` — end-to-end suite in Chromium.
- `npx playwright test --project=webkit` — end-to-end suite in WebKit.

The performance benchmarks (`npm run test:perf`) are not part of the standard checks; run them when a change affects layout or rendering performance.

## Conventions

- **Branches:** `issue-<number>-<short-slug>`, for example `issue-17-split-validation-mode-loud-error`.
- **Commit messages and pull request titles:** a conventional prefix (`feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `ci`, `chore`), with an optional scope, then a short summary and the issue number: `docs(settings): document validationIndicatorMode (#15)`.
- **Versions:** bump only for a release, with `npm version <bump>` from `/dashboard/`, never as part of a feature change.
- **Documentation:** update the matching file in `dashboard/documentation/` when behaviour or settings change.
- **Red Playwright checks (temporary):** the owner decided on 2026-12-30 that, until #19 and #23 are closed, a `risk:low` or `risk:medium` pull request may merge while `Playwright (chromium)` and `Playwright (webkit)` are red or cancelled. Every other check must pass, the review must leave nothing important open, and no new browser test failure caused by the change may be known. State the use of this exception on the pull request. Remove this line when both issues are closed.

<!-- gimli:begin -->

## How work happens here

This repository follows the Gimli development lifecycle. Gimli is a Claude
Code plugin, `gimli@gimli`: its stage skills are `/gimli:<stage>`, its agents
`gimli:<kind>`, and its process documents and scripts ship in the plugin. A
path written `${CLAUDE_PLUGIN_ROOT}/...` below is in the installed plugin,
where the skills read and run it. Claude Code fills that variable in only in
a skill's text: outside a skill, run the stage's `/gimli:<stage>` skill, or
use the plugin's folder that `claude plugin list` shows. How to install the plugin, set a repository
up with `/gimli:setup` and update to a new release is in
[Gimli's installing guide](https://github.com/schalkje/Gimli/blob/main/docs/installing.md).

- Every change starts as a GitHub issue created from the work item template.
  Do not start implementation from an informal request; create or refine an
  issue first.
- Follow the stages in `${CLAUDE_PLUGIN_ROOT}/docs/lifecycle.md` in order:
  Refine, Plan, Build, Test, Evidence, Assess, Review, Merge. Each stage has
  entry and exit criteria. Do not skip a stage or declare one complete
  without meeting its exit criteria. A stage with a skill is run as
  `/gimli:<stage> <issue>`, which hands on to the next stage's skill; the
  table at the end of the lifecycle says which stages have one.
- Assess risk using `${CLAUDE_PLUGIN_ROOT}/docs/risk-assessment.md`. Every
  change gets an AI review; the risk tier decides what human review it needs
  on top of that.
- Mark a pull request ready for review only when the Evidence stage is
  complete: marking it ready starts the AI review on GitHub
  (`.github/workflows/claude-code-review.yml`). It reviews a pull request
  once; if that review skipped, did not finish, or predates later commits,
  run `/code-review <pr>` on the final diff.
  `@claude` in a comment asks Claude for an explanation or a fix. Both
  workflows need the Claude GitHub App and the `CLAUDE_CODE_OAUTH_TOKEN`
  secret.
- Use the `gh` CLI for all GitHub interaction: reading and updating issues,
  commenting, creating pull requests, applying labels.
- Move issues between stages with
  `sh "${CLAUDE_PLUGIN_ROOT}/scripts/stage.sh" <issue> <stage> [note]`, and
  set the risk tier with
  `sh "${CLAUDE_PLUGIN_ROOT}/scripts/risk.sh" <issue> <tier> [note]`, never
  by editing `stage:*` or `risk:*` labels directly. See
  `${CLAUDE_PLUGIN_ROOT}/scripts/README.md`.
- Changes reach `main` only through a squash-merged pull request. Where
  `/gimli:setup --ruleset` has applied the `protect-main` ruleset
  (`${CLAUDE_PLUGIN_ROOT}/scripts/protect-main.sh`), GitHub enforces it with
  no bypass for anyone; see
  `${CLAUDE_PLUGIN_ROOT}/docs/repository-settings.md`. Everything else in
  Review, including human approval, is a process rule GitHub does not check.
- Merge a `risk:high` or higher pull request, or one that adds
  an ADR, only on the owner's explicit instruction in that session, and record
  it in a pull request comment first:
  `Human approval: <owner> instructed the merge on <date>.` `/gimli:merge`
  follows this rule: it merges `risk:low` and `risk:medium` pull requests that
  meet the Review exit criteria with no human step, except one that adds an
  ADR, which stays with the owner. It waits while a person's objection is
  open, and for `risk:medium` records a `Standing approval:` comment first, as
  Review in `${CLAUDE_PLUGIN_ROOT}/docs/lifecycle.md` says.
- Do not change, disable or delete the ruleset or the repository's merge
  settings unless the owner asks in that session. The admin credentials Claude
  runs with could; that is why this rule exists.
- Record decisions and evidence in GitHub, not only in the conversation. Plans
go on the issue as a `## Plan` comment, which for a large change links to its
change folder in `docs/changes/`; test evidence goes in the pull request body.
<!-- gimli:end -->
