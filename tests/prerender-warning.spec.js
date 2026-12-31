import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import { baselineData } from './helpers/api-hooks.js';

/** Whoever generates from an already pre-rendered file is told that sizes may be lost. */
const WARNING = /already pre-rendered.*widths and heights.*are lost/;

/** `rendered` as an older version made it: sizes only inside `prerender`. */
function input(rendered) {
  const data = baselineData();
  if (rendered) data.nodes[0].prerender = { x: 0, y: 0, width: 300, height: 80 };
  return data;
}

test('the command-line script prints the warning', async ({ browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', 'the script starts Chromium itself');
  const run = async (name, rendered) => {
    const source = testInfo.outputPath(`${name}.json`);
    const target = testInfo.outputPath(`${name}.prerender.json`);
    await writeFile(source, JSON.stringify(input(rendered)));
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [
      'scripts/generate-prerender.mjs',
      source,
      target,
    ]);
    expect(JSON.parse(await readFile(target, 'utf8')).nodes[0].prerender).toBeTruthy();
    return stdout + stderr;
  };
  const [plain, rendered] = await Promise.all([run('plain', false), run('rendered', true)]);
  expect(plain).not.toMatch(WARNING);
  expect(rendered).toMatch(WARNING);
});

test('the generator page shows the warning until the next file', async ({ page }) => {
  await page.goto('/dashboard/prerender/prerender-generator.html');
  const warning = page.locator('#warningMessage');
  const generate = async (rendered) => {
    await page.locator('#fileInput').setInputFiles({
      name: 'input.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(input(rendered))),
    });
    await page.locator('#generateBtn').click();
    await expect(page.locator('#statusMessage')).toContainText('successfully', { timeout: 15000 });
    await expect(page.locator('#downloadBtn')).toBeEnabled({ timeout: 15000 });
  };

  await generate(true);
  await expect(warning).toBeVisible();
  await expect(warning).toHaveText(WARNING);
  const download = page.waitForEvent('download');
  await page.locator('#downloadBtn').click();
  await download;
  await expect(page.locator('#statusMessage')).toContainText('downloaded');
  await expect(warning).toBeVisible();

  await generate(false);
  await expect(warning).toBeHidden();
});
