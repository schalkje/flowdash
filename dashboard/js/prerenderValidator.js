// @ts-check
// Prerender freshness validation.
//
// Pre-render JSONs bake in node positions, sizes, and edge paths from a past
// run of the dashboard. If the underlying data changes (nodes added/removed,
// edges added/removed, layout-affecting settings altered), the baked positions
// are stale and produce a wrong layout — silently. This module computes a
// fingerprint over the inputs that would invalidate the prerender, embeds it
// at generation time, and validates it at load time so we can warn (or later,
// hard-fail) on mismatches.
//
// Settings that affect layout are conservatively included. Status,
// theme, and visibility-only settings do NOT affect layout coordinates and
// therefore do NOT invalidate prerender data — keep the subset small and
// defensible.

import { ConfigManager, DEFAULT_SETTINGS, hasEqualWidths } from './configManager.js';

// Each with its default: a default means the same layout whether it is written
// out or left out, so it must not change the outcome of the check.
const LAYOUT_DEFAULTS = {
  nodeSpacing: DEFAULT_SETTINGS.nodeSpacing,
  containerMargin: DEFAULT_SETTINGS.containerMargin,
  layoutMechanism: 'force',
  horizontal: false,
};

/**
 * Walk the node tree and collect ids in deterministic (depth-first) order.
 * @param {Array} nodes - top-level nodes array
 * @returns {Array<string|number>} ordered ids
 */
function collectNodeIds(nodes) {
  const out = [];
  const visit = (list) => {
    if (!Array.isArray(list)) return;
    for (const n of list) {
      if (n && n.id !== undefined) out.push(n.id);
      if (n && Array.isArray(n.children)) visit(n.children);
    }
  };
  visit(nodes);
  return out;
}

/**
 * The ids of the lanes that make their nodes equally wide, sorted. Files made
 * before lanes did that have none in their fingerprint, so such a file is only
 * valid for data without these lanes.
 */
function equalLaneIds(nodes, settings) {
  return (Array.isArray(nodes) ? nodes : []).filter(Boolean).flatMap((n) => {
    const own = String(n.type).toLowerCase() === 'lane' && hasEqualWidths(n, settings);
    return [...(own ? [String(n.id)] : []), ...equalLaneIds(n.children, settings)];
  });
}

/**
 * Stable string hash (FNV-1a 32-bit). Cheap, deterministic, no deps. Returns
 * an 8-char hex string.
 * @param {string} str
 * @returns {string}
 */
function fnv1aHex(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Leave out every value that equals its default. The keys of what is left are
 * in a fixed order, whatever the order in which they were written.
 * @returns {*} what is left, or undefined when nothing is
 */
function withoutDefaults(value, defaults) {
  if (!isPlainObject(value) || !isPlainObject(defaults)) {
    return value === defaults ? undefined : value;
  }
  const out = {};
  const otherKeys = Object.keys(value).filter((key) => !(key in defaults));
  for (const key of [...Object.keys(defaults), ...otherKeys.sort()]) {
    const rest = withoutDefaults(value[key], defaults[key]);
    if (rest !== undefined) out[key] = rest;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The layout-affecting settings that differ from their default. */
function pickLayoutSettings(settings) {
  const out = {};
  for (const [key, defaults] of Object.entries(LAYOUT_DEFAULTS)) {
    const rest = withoutDefaults(settings?.[key], defaults);
    if (rest !== undefined) out[key] = rest;
  }
  return out;
}

/**
 * The forms that a fingerprint made before the defaults were left out may
 * have: exactly the settings as written in the file, when those are known, and
 * each setting either without its defaults or complete.
 * @param {object} settings - settings in use, with or without the defaults
 * @param {object} written - settings as written, before the defaults were merged in
 */
function layoutSettingsAsWritten(settings, written) {
  const short = pickLayoutSettings(settings);
  let forms = [{}];
  for (const [key, defaults] of Object.entries(LAYOUT_DEFAULTS)) {
    const value = settings?.[key] === undefined ? defaults : settings[key];
    const full = isPlainObject(value) ? ConfigManager.deepMerge(defaults, value) : value;
    forms = forms.flatMap((form) => [
      key in short ? { ...form, [key]: short[key] } : form,
      { ...form, [key]: full },
    ]);
  }

  // Only when they mean the same: the settings in use may have changed since
  if (JSON.stringify(pickLayoutSettings(written)) === JSON.stringify(short)) {
    const asWritten = {};
    for (const key of Object.keys(LAYOUT_DEFAULTS)) {
      if (written && key in written) asWritten[key] = written[key];
    }
    forms.push(asWritten);
  }
  return forms;
}

/**
 * Compute a fingerprint over the inputs that would invalidate prerender data:
 * the set of node IDs, the set of edge IDs (or source/target pairs if no
 * edge.id is present), the layout-affecting settings that differ from
 * their default, and the lanes whose nodes are equally wide.
 *
 * The fingerprint is order-stable and small (8 hex chars).
 *
 * @param {{nodes?: Array, edges?: Array, settings?: object}} data
 * @returns {string} fingerprint
 */
export function computeFingerprint(data) {
  if (!data) return fnv1aHex('');
  return fingerprintWith(data, pickLayoutSettings(data.settings));
}

function fingerprintWith(data, layout) {
  const nodeIds = collectNodeIds(data.nodes || [])
    .slice()
    .sort();
  const edgeKeys = (data.edges || [])
    .map((e) => (e && e.id !== undefined ? `e:${e.id}` : `${e?.source}->${e?.target}`))
    .sort();
  const equalLanes = equalLaneIds(data.nodes, data.settings).sort();
  const canonical = JSON.stringify({
    nodeIds,
    edgeKeys,
    layout,
    ...(equalLanes.length > 0 && { equalLanes }),
  });
  return fnv1aHex(canonical);
}

/**
 * Validate that the embedded prerender fingerprint still matches the data.
 *
 * Returns { ok, reason }. `ok === false` means the prerender data is stale
 * and should not be used; the caller should fall back to a cold load.
 *
 * Files made before fingerprints left out the defaults stay valid: a
 * fingerprint over the same settings with defaults written out is accepted.
 *
 * If no fingerprint is embedded (older prerender JSONs), the data is accepted
 * unless it has a lane with equal widths: such a file holds other widths.
 *
 * @param {{nodes?: Array, edges?: Array, settings?: object}} data
 * @param {object} [writtenSettings] settings as written in the file, when the
 *   defaults have been merged into data.settings since
 * @returns {{ok: boolean, reason: string, expected?: string, actual?: string}}
 */
export function validatePrerenderFreshness(data, writtenSettings = data?.settings) {
  const meta = data?.settings?.prerenderMetadata;
  const expected = meta?.fingerprint;
  if (!expected) {
    // Made before there were fingerprints, so also before lanes had equal widths
    const ok = equalLaneIds(data?.nodes, data?.settings).length === 0;
    return { ok, reason: meta ? 'no-fingerprint' : 'no-metadata' };
  }
  const actual = computeFingerprint(data);
  if (actual === expected) return { ok: true, reason: 'match', expected, actual };
  for (const layout of layoutSettingsAsWritten(data.settings, writtenSettings)) {
    if (fingerprintWith(data, layout) === expected) {
      return { ok: true, reason: 'match', expected, actual };
    }
  }
  return { ok: false, reason: 'mismatch', expected, actual };
}
