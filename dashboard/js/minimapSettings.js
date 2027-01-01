import { copyOf } from './configManager.js';

/**
 * What a page wrote as minimap settings, with the defaults filled in, per settings
 * object that a dashboard uses. The object itself changes: with the buttons of the
 * minimap, for example. `left` is how it was when the dashboard went to other data.
 */
const records = new WeakMap();

const isObject = (value) => value !== null && typeof value === 'object';

function isSame(a, b) {
  if (!isObject(a) || !isObject(b)) return Object.is(a, b);
  const keys = Object.keys(a);
  return (
    Array.isArray(a) === Array.isArray(b) &&
    keys.length === Object.keys(b).length &&
    keys.every((key) => key in b && isSame(a[key], b[key]))
  );
}

/** Puts the values that differ between `before` and `after` over those of `target`. */
function withChanges(target, before, after) {
  if (!isObject(target) || !isObject(before) || !isObject(after)) {
    return isSame(before, after) ? target : copyOf(after);
  }
  const result = copyOf(target);
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!isSame(before[key], after[key])) result[key] = copyOf(after[key]);
  }
  return result;
}

/** Call this with merged settings before a dashboard uses them. */
export function recordMinimapSettings(settings) {
  if (!records.has(settings)) records.set(settings, { written: copyOf(settings.minimap) });
}

/**
 * The settings of the minimap when a dashboard goes from one settings object to another.
 * What the page wrote differently gets its new value. The rest stays as it is now,
 * whoever set it, so that equal data never undoes what the user did.
 */
export function carryOverMinimap(current, next) {
  if (current === next) return;
  const from = records.get(current);
  const to = records.get(next);
  if (!from || !to) return;
  from.left = copyOf(current.minimap);
  // Shown before, and changed by the page since: that counts as written
  if ('left' in to) to.written = withChanges(to.written, to.left, next.minimap);

  next.minimap = withChanges(current.minimap, from.written, to.written);
  if (isObject(next.minimap) && from.written?.mode !== to.written.mode) {
    // A new mode starts as on a new dashboard
    for (const key of ['enabled', 'pinned', 'collapsed']) next.minimap[key] = to.written[key];
  }
}

export function isMinimapOn(minimap) {
  return (
    isObject(minimap) &&
    minimap.enabled !== false &&
    minimap.mode !== 'hidden' &&
    minimap.mode !== 'disabled'
  );
}
