import { copyOf } from './configManager.js';

/**
 * What a page wrote as minimap settings, with the defaults filled in, per settings
 * object that a dashboard uses. The object itself changes: with the buttons of the
 * minimap, for example. `left` is how it was when the dashboard went to other data.
 */
const records = new WeakMap();

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function isSame(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) return isSame({ ...a }, { ...b });
  if (!isObject(a) || !isObject(b)) return Object.is(a, b);
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length && keys.every((key) => key in b && isSame(a[key], b[key]))
  );
}

/**
 * Puts the values that differ between `before` and `after` over those of `target`. A size
 * is one value, also when it is given as a width and height.
 */
function withChanges(target, before, after) {
  if (!isObject(target) || !isObject(before) || !isObject(after)) {
    return isSame(before, after) ? target : copyOf(after);
  }
  const result = copyOf(target);
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    result[key] =
      key === 'size' && !isSame(before.size, after.size)
        ? copyOf(after.size)
        : withChanges(result[key], before[key], after[key]);
  }
  return result;
}

/**
 * The settings as a minimap starts with them on a new dashboard. Every way to have no
 * minimap becomes the mode 'disabled'. An empty mode stays empty, as what it means
 * depends on the width of the window when the minimap starts.
 */
export function startSettings(minimap) {
  const start = isObject(minimap) ? copyOf(minimap) : {};
  start.enabled = isObject(minimap) && start.enabled !== false;
  if (!start.enabled || start.mode === 'hidden') start.mode = 'disabled';
  start.mode ||= null;
  if (start.mode === 'always') {
    start.collapsed = false;
    start.pinned = true;
  }
  if (start.mode === 'hover') start.collapsed ??= true; // show button by default
  return start;
}

/**
 * Call this with merged settings before a dashboard uses them.
 * @returns {object} what the page wrote in them, as a minimap starts with it
 */
export function readMinimapSettings(settings) {
  let record = records.get(settings);
  if (!record) {
    record = { written: copyOf(settings.minimap) };
    records.set(settings, record);
  } else if ('left' in record) {
    // Shown before, and changed by the page since: that counts as written
    record.written = withChanges(record.written, record.left, settings.minimap);
    delete record.left;
  }
  return startSettings(record.written);
}

/** Call this when a dashboard goes from these settings to other ones. */
export function leaveMinimapSettings(settings) {
  const record = settings && records.get(settings);
  if (record) record.left = copyOf(settings.minimap);
}

/**
 * The settings of the minimap after a refresh. What the page wrote differently gets its
 * new value. The rest stays as it is now, whoever set it, so that equal data never
 * undoes what the user did.
 * @param {object} current - settings in use until now
 * @param {object} before - of the data before, from readMinimapSettings()
 * @param {object} after - of the new data, from readMinimapSettings()
 */
export function carryOverMinimap(current, before, after) {
  // The page can have replaced the settings by an object with only some of them.
  const complete = copyOf(before);
  if (isObject(current)) Object.assign(complete, { enabled: true }, copyOf(current));
  if (isSame(before, after)) {
    return isObject(current) || current === undefined ? complete : current;
  }
  const result = withChanges(complete, before, after);
  if (before.mode !== after.mode) {
    // A new mode starts as on a new dashboard, also when the user had chosen it already
    for (const key of ['enabled', 'pinned', 'collapsed']) result[key] = after[key];
  }
  return result;
}

export function isMinimapOn(minimap) {
  return (
    isObject(minimap) &&
    minimap.enabled !== false &&
    minimap.mode !== 'hidden' &&
    minimap.mode !== 'disabled'
  );
}
