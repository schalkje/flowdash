// The package as a user gets it: packed, installed in an empty project and imported by name (#26).
import { execFileSync, execSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { baselineData } from './helpers/api-hooks.js';

const TYPES = { '.js': 'text/javascript', '.css': 'text/css' };

let folder;
let project;
let files;

test.beforeAll(() => {
  // The real path: on macOS the temporary folder is a link, and import.meta.resolve() follows it
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'flowdash-package-')));
  project = join(folder, 'project');
  mkdirSync(project);
  writeFileSync(join(project, 'package.json'), '{ "private": true }');
  // Without scripts: the bundle needs a build, and is not what is imported here
  const pack = execSync(`npm pack --json --ignore-scripts --pack-destination "${folder}"`, {
    cwd: 'dashboard',
    encoding: 'utf8',
  });
  const packed = Object.values(JSON.parse(pack))[0];
  files = packed.files.map(({ path }) => path);
  const options = '--offline --ignore-scripts --no-audit --no-fund';
  execSync(`npm install ${options} "${join(folder, packed.filename)}"`, { cwd: project });
});

test.afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

test('the installed package can be imported by name and draws a dashboard', async ({ page }) => {
  const resolve = "console.log(import.meta.resolve('flowdash'))";
  const entry = fileURLToPath(
    execFileSync(process.execPath, ['--input-type=module', '-e', resolve], {
      cwd: project,
      encoding: 'utf8',
    }).trim(),
  );
  expect(existsSync(entry), `${entry} exists`).toBe(true);

  const root = join(project, 'node_modules', 'flowdash');
  const url = (path) => `/installed${path.slice(root.length).replaceAll('\\', '/')}`;
  await page.route('**/installed/**', (route) => {
    const path = join(root, new URL(route.request().url()).pathname.replace('/installed/', ''));
    if (!existsSync(path)) return route.fulfill({ status: 404 });
    return route.fulfill({ body: readFileSync(path), contentType: TYPES[extname(path)] });
  });
  await page.route('**/installed.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html>
        <link rel="stylesheet" href="/installed/flowdash.css" />
        <script src="/dashboard/libs/d3.min.js"></script>
        <script type="importmap">{ "imports": { "flowdash": "${url(entry)}" } }</script>
        <div><svg id="graph" width="800" height="600"></svg></div>`,
    }),
  );
  const failed = [];
  page.on('response', (response) => {
    if (response.url().includes('/installed/') && !response.ok()) failed.push(response.url());
  });
  await page.goto('/installed.html');

  const names = await page.evaluate(async (data) => {
    const flowdash = await import('flowdash');
    await new flowdash.Dashboard(data).initialize('#graph');
    return { named: Object.keys(flowdash), default: Object.keys(flowdash.default) };
  }, baselineData());

  expect(names.named).toEqual(expect.arrayContaining(['Dashboard', 'createAndInitDashboard']));
  expect(names.default).toEqual(expect.arrayContaining(['Dashboard', 'createAndInitDashboard']));
  await expect(page.locator('#graph g[id="leaf-a1"]')).toBeVisible();
  expect(failed).toEqual([]);
});

test('the package has the styles and no helpers of the demo pages', () => {
  expect(files).toEqual(expect.arrayContaining(['flowdash.css', 'themes/dark/flowdash.css']));
  expect(files.filter((path) => path.includes('demo'))).toEqual([]);
});
