// Measuring a text is slow, so a width is kept until the browser gets a turn (#29).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTextWidth } from '../js/utils.js';

let measured;
let theme;

beforeEach(() => {
  measured = [];
  const selection = {
    append: () => selection,
    attr: () => selection,
    remove: () => selection,
    text(value) {
      measured.push(value);
      return selection;
    },
    node: () => ({ getBBox: () => ({ width: measured.length * 10 }) }),
  };
  vi.stubGlobal('d3', { select: () => selection });
  theme = 'light';
  vi.stubGlobal('document', { documentElement: { getAttribute: () => theme } });
});

afterEach(() => vi.unstubAllGlobals());

describe('getTextWidth', () => {
  it('measures a text once in the same turn', () => {
    expect([getTextWidth('a'), getTextWidth('b'), getTextWidth('a')]).toEqual([10, 20, 10]);
    expect(measured).toEqual(['a', 'b']);
  });

  it('measures again in another theme', () => {
    getTextWidth('a');
    theme = 'dark';

    expect(getTextWidth('a')).toBe(20);
  });

  it('measures again in a later turn, as the styles can have changed', async () => {
    getTextWidth('a');
    await Promise.resolve();

    expect(getTextWidth('a')).toBe(20);
    expect(measured).toEqual(['a', 'a']);
  });
});
