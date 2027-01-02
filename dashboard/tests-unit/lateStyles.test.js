// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The rules for the status Late are in the base styles and, for a page that loads
// only a theme, in every theme. These copies have to stay the same.
const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

const base = read('flowdash.css');
const start = base.indexOf("\n.shape.shape[status='Late']") + 1;
const rules = base.slice(start, base.indexOf('/*\n    Labels', start)).trim();

const themes = readdirSync(new URL('../themes/', import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

describe('the styles of the status Late', () => {
  it('finds the rules and the themes', () => {
    expect(start).toBeGreaterThan(0);
    expect(rules).toContain('--fd-status-late-expanded-opacity');
    expect(rules).toContain('.header-text.header-text');
    expect(themes.length).toBeGreaterThanOrEqual(10);
  });

  it.each(themes)('%s has the same rules as the base styles', (theme) => {
    const css = read(`themes/${theme}/flowdash.css`);
    expect(css).toContain(rules);
    for (const name of ['', '-accent', '-expanded-opacity']) {
      expect(css).toContain(`--fd-status-late${name}: `);
    }
  });
});
