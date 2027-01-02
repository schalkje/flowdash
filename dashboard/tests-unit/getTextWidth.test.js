// Measuring a text is slow, so widths are kept while a dashboard is built (#29).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTextWidth, keepTextWidths } from '../js/utils.js';

let measured;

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
});

afterEach(() => vi.unstubAllGlobals());

describe('getTextWidth', () => {
  it('measures with each call', () => {
    expect([getTextWidth('a'), getTextWidth('a')]).toEqual([10, 20]);
  });

  it('measures a text once during keepTextWidths, and again after it', () => {
    const widths = keepTextWidths(() => ['a', 'b', 'a'].map(getTextWidth));

    expect(widths).toEqual([10, 20, 10]);
    expect(getTextWidth('a')).toBe(30);
    expect(measured).toEqual(['a', 'b', 'a']);
  });

  it('measures again after keepTextWidths failed', () => {
    const fail = () => {
      getTextWidth('a');
      throw new Error('failed');
    };

    expect(() => keepTextWidths(fail)).toThrow('failed');
    expect(getTextWidth('a')).toBe(20);
  });
});
