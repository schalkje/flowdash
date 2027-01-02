// The production bundle keeps the warnings and errors of the library (#25).
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

let folder;
let printed;
let flowDashboard;

beforeAll(async () => {
  const webpack = require('webpack');
  const config = require('../webpack.config.cjs')({}, { mode: 'production' });
  folder = mkdtempSync(join(tmpdir(), 'flowdash-bundle-'));
  config.output.path = folder;
  await new Promise((resolve, reject) => {
    webpack(config, (error, stats) => {
      if (error || stats.hasErrors()) reject(error || new Error(stats.toString('errors-only')));
      else resolve();
    });
  });

  printed = [];
  const print = (type) => (text) => printed.push(`${type}: ${text}`);
  const console = Object.fromEntries(
    ['log', 'info', 'debug', 'group', 'groupEnd', 'table', 'warn', 'error'].map((type) => [
      type,
      print(type),
    ]),
  );
  const window = { addEventListener() {} };
  const bundle = readFileSync(join(folder, 'flowdash.min.js'), 'utf8');
  runInNewContext(bundle, { window, console, performance, setTimeout, clearTimeout });
  flowDashboard = window.flowDashboard;
}, 120000);

afterAll(() => {
  if (folder) rmSync(folder, { recursive: true, force: true });
});

describe('production bundle', () => {
  it('prints warnings and errors, and no metrics', () => {
    const dashboard = new flowDashboard.Dashboard({ settings: {}, nodes: [], edges: [] });
    dashboard.main.root = { getNode: () => null };
    dashboard.performanceMetrics.phases = { nodeCreation: 9, total: 10 };

    dashboard.reportPerformanceMetrics();
    dashboard.setNodeClickCallback('not a function');
    dashboard.updateNodeStatus('no-such-node', 'Ready');

    expect(printed).toEqual([
      'warn: setNodeClickCallback: callback must be a function',
      'error: updateNodeStatus: Node not found:',
    ]);
  });
});
