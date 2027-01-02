import { readdirSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { ConfigManager } from '../js/configManager.js';
import { computeFingerprint, validatePrerenderFreshness } from '../js/prerenderValidator.js';

const DATA_DIR = new URL('../data/', import.meta.url);
const prerenderFiles = readdirSync(DATA_DIR).filter((name) => name.endsWith('.prerender.json'));
const readData = (name) => JSON.parse(readFileSync(new URL(name, DATA_DIR), 'utf8'));

/** Data as the generator writes it, with a fingerprint over the given settings. */
function generated(settings = {}) {
  const data = {
    nodes: [{ id: 'root', children: [{ id: 'a' }, { id: 'b' }] }],
    edges: [{ source: 'a', target: 'b' }],
    settings,
  };
  return withFingerprint(data, computeFingerprint(data));
}

const withFingerprint = (data, fingerprint) => ({
  ...data,
  settings: { ...data.settings, prerenderMetadata: { fingerprint } },
});

const withSettings = (data, settings) => ({
  ...data,
  settings: { ...data.settings, ...settings },
});

const mergedWithDefaults = (data) => ({
  ...data,
  settings: ConfigManager.mergeWithDefaults(data.settings),
});

const isFresh = (data) => validatePrerenderFreshness(data).ok;

describe('validatePrerenderFreshness: existing files', () => {
  it('finds the pre-rendered files', () => {
    expect(prerenderFiles).toHaveLength(7);
  });

  it.each(prerenderFiles)('accepts %s as written and with the defaults merged in', (name) => {
    const data = readData(name);
    expect(data.settings.prerenderMetadata.fingerprint).toBeTruthy();
    expect(isFresh(data)).toBe(true);
    expect(isFresh(mergedWithDefaults(data))).toBe(true);
  });
});

describe('validatePrerenderFreshness: files made before defaults were left out', () => {
  // Fingerprints computed with that version, over the settings as written
  const older = (settings, fingerprint) =>
    withFingerprint({ ...generated(), settings }, fingerprint);

  it.each([
    ['keys in another order', { nodeSpacing: { vertical: 5, horizontal: 40 } }, '3b3d2f67'],
    ['part of a setting, a default', { nodeSpacing: { horizontal: 20 } }, '387a7826'],
    ['part of a setting', { containerMargin: { top: 20, right: 8 } }, '2527077d'],
    ['a complete setting', { nodeSpacing: { horizontal: 20, vertical: 10 } }, 'c05be0ad'],
  ])('accepts %s', (_, settings, fingerprint) => {
    const data = older(settings, fingerprint);
    expect(isFresh(data)).toBe(true);
    expect(validatePrerenderFreshness(mergedWithDefaults(data), data.settings).ok).toBe(true);
  });

  it('rejects settings that changed after they were written', () => {
    const data = older({ nodeSpacing: { vertical: 5, horizontal: 40 } }, '3b3d2f67');
    const changed = withSettings(data, { nodeSpacing: { vertical: 5, horizontal: 41 } });
    expect(validatePrerenderFreshness(mergedWithDefaults(changed), data.settings).ok).toBe(false);
  });
});

describe('validatePrerenderFreshness: defaults', () => {
  it.each([
    ['no layout settings', {}],
    ['part of the defaults', { nodeSpacing: { horizontal: 20 } }],
    ['a part that is not the default', { nodeSpacing: { horizontal: 40 } }],
    ['keys in another order', { nodeSpacing: { vertical: 5, horizontal: 40 } }],
    ['part of the keys in another order', { containerMargin: { left: 20, top: 20 } }],
    ['all of a setting', { containerMargin: { top: 1, right: 8, bottom: 8, left: 8 } }],
  ])('accepts data generated with %s once the defaults are merged in', (_, settings) => {
    const data = generated(settings);
    expect(isFresh(data)).toBe(true);
    expect(isFresh(mergedWithDefaults(data))).toBe(true);
  });

  it('accepts defaults that are written out at load time only', () => {
    const settings = {
      nodeSpacing: { horizontal: 20, vertical: 10 },
      layoutMechanism: 'force',
      horizontal: false,
    };
    expect(isFresh(withSettings(generated(), settings))).toBe(true);
  });
});

describe('validatePrerenderFreshness: outdated data', () => {
  it.each([
    ['nodeSpacing', { nodeSpacing: { horizontal: 21, vertical: 10 } }],
    ['containerMargin', { containerMargin: { top: 9, right: 8, bottom: 8, left: 8 } }],
    ['layoutMechanism', { layoutMechanism: 'grid' }],
    ['horizontal', { horizontal: true }],
  ])('rejects another value of %s', (_, settings) => {
    expect(isFresh(mergedWithDefaults(withSettings(generated(), settings)))).toBe(false);
  });

  it('rejects a return to the default', () => {
    const data = generated({ nodeSpacing: { horizontal: 40, vertical: 10 } });
    const changed = withSettings(data, { nodeSpacing: { horizontal: 20, vertical: 10 } });
    expect(isFresh(mergedWithDefaults(changed))).toBe(false);
  });

  it('rejects an added and a removed node', () => {
    const data = generated();
    const root = data.nodes[0];
    const added = { ...root, children: [...root.children, { id: 'c' }] };
    const removed = { ...root, children: root.children.slice(1) };
    expect(isFresh({ ...data, nodes: [added] })).toBe(false);
    expect(isFresh({ ...data, nodes: [removed] })).toBe(false);
  });

  it('rejects an added and a removed edge', () => {
    const data = generated();
    expect(isFresh({ ...data, edges: [...data.edges, { source: 'b', target: 'a' }] })).toBe(false);
    expect(isFresh({ ...data, edges: [] })).toBe(false);
  });
});

describe('validatePrerenderFreshness: data without a fingerprint', () => {
  it('stays accepted', () => {
    expect(isFresh({ nodes: [], edges: [] })).toBe(true);
    expect(isFresh({ nodes: [], edges: [], settings: { prerenderMetadata: {} } })).toBe(true);
  });
});

describe('fingerprint: lanes with equal widths', () => {
  const made = (type, layout, settings = {}) => ({
    nodes: [{ id: 'root', type, ...(layout && { layout }), children: [{ id: 'a' }] }],
    edges: [],
    settings,
  });
  // What the fingerprint was before lanes made their nodes equally wide
  const earlier = computeFingerprint(made('Columns'));

  it('differs from an earlier file when a lane has equal widths', () => {
    expect(computeFingerprint(made('Lane'))).not.toBe(earlier);
    expect(computeFingerprint(made('lane'))).toBe(computeFingerprint(made('Lane')));
  });

  it('is the same as in an earlier file when they are off', () => {
    expect(computeFingerprint(made('Lane', null, { equalLaneWidths: false }))).toBe(earlier);
    expect(computeFingerprint(made('Lane', { equalWidths: false }))).toBe(earlier);
  });

  it('does not change when the default is written out', () => {
    expect(computeFingerprint(made('Lane', null, { equalLaneWidths: true }))).toBe(
      computeFingerprint(made('Lane')),
    );
  });

  it('does not accept a file without a fingerprint, unless they are off', () => {
    expect(isFresh(made('Lane'))).toBe(false);
    expect(isFresh(withSettings(made('Lane'), { prerenderMetadata: {} }))).toBe(false);
    expect(isFresh(made('Lane', null, { equalLaneWidths: false }))).toBe(true);
    expect(isFresh(made('Columns'))).toBe(true);
  });

  it('notices a lane that turns them on by itself', () => {
    const settings = { equalLaneWidths: false };
    expect(computeFingerprint(made('Lane', { equalWidths: true }, settings))).not.toBe(earlier);
  });
});
