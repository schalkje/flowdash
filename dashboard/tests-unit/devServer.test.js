// `npm start` serves the dashboard with a bundle of the current code (#86).
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

let server;
let config;

const read = async (path) => {
  const response = await fetch(`http://localhost:${server.options.port}${path}`);
  return { status: response.status, text: await response.text() };
};

beforeAll(async () => {
  const webpack = require('webpack');
  const serverModule = require('webpack-dev-server');
  const WebpackDevServer = serverModule.default ?? serverModule;
  config = require('../webpack.config.cjs')({}, { mode: 'development' });
  config.mode = 'development';
  config.infrastructureLogging = { level: 'none' };
  config.stats = 'none';
  const compiler = webpack(config);
  const built = new Promise((resolve, reject) => {
    compiler.hooks.failed.tap('test', reject);
    compiler.hooks.done.tap('test', (stats) =>
      stats.hasErrors() ? reject(new Error(stats.toString('errors-only'))) : resolve(),
    );
  });
  server = new WebpackDevServer({ ...config.devServer, port: 'auto', open: false }, compiler);
  await server.start();
  await built;
}, 120000);

afterAll(() => server?.stop());

describe('development server', () => {
  it('serves the page that it opens', async () => {
    const page = await read(config.devServer.open[0]);

    expect(page.status).toBe(200);
    expect(page.text).toContain('src="dist/flowdash.min.js"');
  });

  it('serves a bundle with the library and the reload client', async () => {
    const bundle = await read('/dashboard/dist/flowdash.min.js');

    expect(bundle.status).toBe(200);
    expect(bundle.text).toContain('./js/dashboard.js');
    expect(bundle.text).toMatch(/webpack-dev-(server|middleware)\/client/);
  });
});
