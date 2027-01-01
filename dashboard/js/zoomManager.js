import { ConfigManager } from './configManager.js';

/** Whether the width or height differs by more than `share` of what it was. */
const sizeDiffers = (before, after, share) =>
  Math.abs(after.width - before.width) > before.width * share ||
  Math.abs(after.height - before.height) > before.height * share;

/** Whether two transforms show the same, apart from rounding. */
const isSameView = (a, b) =>
  Math.abs(a.k - b.k) < 0.001 * b.k && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1;

/** Per element, what d3 set on the window at its last drag, to see the button released. */
const dragHandlers = new WeakMap();

const handlerOnWindow = () => d3.select(window).on('mouseup.zoom');

/**
 * Keeps track of the drags of a zoom behavior, for endZoomGesture(). d3's own record,
 * `__zooming`, is gone when a drag starts while d3 still waits for the wheel to stop.
 */
export function trackDrags(zoom) {
  return zoom.on('start.drags', function ({ sourceEvent }) {
    if (sourceEvent?.type === 'mousedown') dragHandlers.set(this, handlerOnWindow());
  });
}

/**
 * Ends a drag or wheel zoom that is under way on an element whose zoom behavior
 * is being removed. During a drag, d3 listens on the window until the button is
 * released, and `.on('.zoom', null)` on the element does not end that.
 */
export function endZoomGesture(element) {
  clearTimeout(element.__zooming?.wheel);
  delete element.__zooming;
  // Another one on the window belongs to a drag of another element.
  const handler = dragHandlers.get(element);
  if (handler && handler === handlerOnWindow()) {
    d3.select(window).on('mousemove.zoom mouseup.zoom', null);
    d3.dragEnable(window);
  }
}

export class ZoomManager {
  constructor(dashboard) {
    this.dashboard = dashboard;
    this.lastContentBounds = null;
    this.lastRootBounds = null;
    this.lastFitK = 1;
    this._syncing = false;
    /**
     * The animation of the main view that is under way: whether it goes to the whole graph,
     * and the content bounds that the last layout change before it was handled with.
     */
    this.animation = null;
  }

  get zoomSettings() {
    const s = this.dashboard?.data?.settings || {};
    return s.zoom || {};
  }

  approximatelyEqual(a, b) {
    const epsPct = this.zoomSettings.epsilonPct ?? 0.005;
    const epsAbs = 1e-6;
    const eps = Math.max(epsAbs, Math.abs(epsPct * (b || 1)));
    return Math.abs((a || 0) - (b || 0)) <= eps;
  }

  getViewport() {
    // With centered viewBox, viewport center is (0,0) in SVG coordinates
    return {
      width: this.dashboard.main.width || 1,
      height: this.dashboard.main.height || 1,
      cx: 0,
      cy: 0,
    };
  }

  computeFit(contentBounds) {
    const vp = this.getViewport();
    const contentW = Math.max(1, contentBounds.width || 1);
    const contentH = Math.max(1, contentBounds.height || 1);
    const fitK = Math.min(vp.width / contentW, vp.height / contentH);
    const cx = (contentBounds.x || 0) + contentW / 2;
    const cy = (contentBounds.y || 0) + contentH / 2;
    const x = vp.cx - fitK * cx;
    const y = vp.cy - fitK * cy;
    return { fitK, fitTransform: d3.zoomIdentity.translate(x, y).scale(fitK) };
  }

  /** The size of the graph. While new data loads there is no graph to measure, so it is the last one. */
  getGraphBounds() {
    const loading = this.dashboard._initialLoading;
    return (loading && this.lastContentBounds) || this.dashboard.getContentBBox();
  }

  /**
   * The box of the outermost node, which can differ from the size of the graph. While new data
   * loads, or the node is not in the page, it is the last one.
   */
  getRootBounds() {
    const loading = this.dashboard._initialLoading;
    return (loading && this.lastRootBounds) || this.dashboard.getRootBBox() || this.lastRootBounds;
  }

  recomputeBaselineFit(bounds = this.getGraphBounds(), rootBounds = this.getRootBounds()) {
    const { fitK, fitTransform } = this.computeFit(bounds);
    this.dashboard.main.fitK = fitK;
    this.dashboard.main.fitTransform = fitTransform;
    this.lastContentBounds = bounds;
    this.lastRootBounds = rootBounds || this.lastRootBounds;
    this.lastFitK = fitK;
    this.dashboard.minimap.updateScaleIndicator?.();
    return { fitK, fitTransform, bounds };
  }

  preserveKAndRecenter(oldTransform, oldBounds, newBounds) {
    const k = oldTransform.k || 1;
    // Keep same world center as before (use old content center)
    const worldCx = (oldBounds.x || 0) + (oldBounds.width || 0) / 2;
    const worldCy = (oldBounds.y || 0) + (oldBounds.height || 0) / 2;
    const vp = this.getViewport();
    const x = vp.cx - k * worldCx;
    const y = vp.cy - k * worldCy;
    return d3.zoomIdentity.translate(x, y).scale(k);
  }

  applyTransform(transform, { animate = false, duration = 500 } = {}) {
    // Apply via d3 zoom behavior to keep state and minimap in sync.
    // Returns a Promise that resolves on transition end (animated) or in a
    // microtask (synchronous), so callers like Dashboard.panToBounds can
    // await viewport changes.
    if (animate) return this.animateView(duration, this.dashboard.main.zoom.transform, transform);
    this.dashboard.main.svg.call(this.dashboard.main.zoom.transform, transform);
    return Promise.resolve();
  }

  /**
   * Animates the main view with a method of d3's zoom behavior, such as `scaleBy`.
   * @returns {Promise<void>} resolves when the animation ends, or something stops it
   */
  animateView(duration, method, ...args) {
    // An animation of the minimap, as after a double-click on it, would stop this one.
    this.dashboard.minimap?.svg?.interrupt();
    return new Promise((resolve) => {
      const transition = this.dashboard.main.svg.transition().duration(duration);
      const animation = { bounds: this.lastContentBounds, toWholeGraph: false };
      this.animation = animation;
      const done = () => {
        if (this.animation === animation) this.animation = null;
        resolve();
      };
      // d3 sends 'cancel' instead of 'interrupt' when the animation had not started yet
      transition.on('end', done).on('interrupt', done).on('cancel', done);
      transition.call(method, ...args);
    });
  }

  /**
   * Animates the main view to the whole graph, and follows it: when the baseline fit changes,
   * the same animation goes on from where it is to the new one, and still ends in time.
   * @param {number} duration
   * @param {() => object} [computeTarget] another view to go to, computed again at each new baseline
   * @returns {Promise<void>} resolves when the animation ends, or something stops it
   */
  animateToFit(duration, computeTarget = () => this.dashboard.main.fitTransform) {
    const { main } = this.dashboard;
    // The baseline can be missing before the first layout change, and old after a resize.
    const content = this.getGraphBounds();
    if (content) Object.assign(main, this.computeFit(content));
    this.lastRootBounds = this.getRootBounds();
    let baseline = main.fitTransform;
    let target = computeTarget();
    const getFit = () => {
      if (baseline !== main.fitTransform) {
        baseline = main.fitTransform;
        target = computeTarget();
      }
      return target || d3.zoomIdentity;
    };
    const ended = this.animateView(duration, (transition) => {
      transition.call(main.zoom.transform, getFit);
      const createStep = transition.tween('zoom');
      transition.tween('zoom', function (...args) {
        let fit = getFit();
        let step = createStep.apply(this, args);
        let start = 0;
        let previous = 0;
        return (t) => {
          if (fit !== getFit()) {
            fit = getFit();
            step = createStep.apply(this, args);
            start = previous;
          }
          previous = t;
          step((t - start) / (1 - start));
        };
      });
    });
    this.animation.toWholeGraph = true;
    return ended;
  }

  /**
   * Animates the main view to the outermost node, and follows it like animateToFit().
   * A small node gets its minimum size at the zoom level that the animation starts from.
   */
  animateToRoot(duration) {
    const { k } = this.dashboard.main.transform;
    return this.animateToFit(duration, () => {
      const bbox = this.lastRootBounds;
      if (!bbox) return this.dashboard.main.fitTransform;
      const box = this.dashboard.computeSaneNodeBoundingBox(this.dashboard.main.root, { k, bbox });
      return this.computeFit(this.expandToMinimumTarget(box, k)).fitTransform;
    });
  }

  /**
   * Clamp a pan-only transform against the diagram's outer content bounds so
   * the viewport never reveals whitespace beyond the diagram. Scale `k` is
   * preserved. When the diagram is smaller than the viewport on an axis,
   * the diagram is centered on that axis.
   *
   * Extracted as a reusable helper (issue #14, task 4.1) so both
   * zoomToBoundingBox and panToBounds can share the clamp.
   */
  clampPanTransform(transform, { contentBounds = null } = {}) {
    const bounds =
      contentBounds || (this.dashboard.getContentBBox ? this.dashboard.getContentBBox() : null);
    if (!bounds) return transform;
    const vp = this.getViewport();
    const k = transform.k || 1;
    const bw = bounds.width || 0;
    const bh = bounds.height || 0;
    let tx = transform.x;
    let ty = transform.y;
    if (bw * k <= vp.width) {
      tx = -k * (bounds.x + bw / 2);
    } else {
      const maxX = -vp.width / 2 - k * bounds.x;
      const minX = vp.width / 2 - k * (bounds.x + bw);
      tx = Math.min(maxX, Math.max(minX, tx));
    }
    if (bh * k <= vp.height) {
      ty = -k * (bounds.y + bh / 2);
    } else {
      const maxY = -vp.height / 2 - k * bounds.y;
      const minY = vp.height / 2 - k * (bounds.y + bh);
      ty = Math.min(maxY, Math.max(minY, ty));
    }
    return d3.zoomIdentity.translate(tx, ty).scale(k);
  }

  initializeZoomBehavior() {
    const s = this.zoomSettings;
    const [minK, maxK] = s.scaleExtent || [0.1, 40];
    const zoom = d3
      .zoom()
      .filter((event) => event?.type !== 'dblclick')
      .scaleExtent([minK, maxK])
      .wheelDelta((event) => -event.deltaY * (event.deltaMode ? 120 : 1) * 0.002)
      .on('zoom', (event) => this.onMainZoom(event));
    return trackDrags(zoom);
  }

  onMainZoom(event) {
    if (this._syncing) return;
    this._syncing = true;
    this.dashboard.main.transform.k = event.transform.k;
    this.dashboard.main.transform.x = event.transform.x;
    this.dashboard.main.transform.y = event.transform.y;
    this.dashboard.main.container.attr('transform', event.transform);
    this.dashboard.minimap?.syncZoom(event.transform);
    if (this.dashboard.minimap?.active) {
      this.dashboard.minimap.scheduleUpdate(event.transform);
    }
    this._syncing = false;
  }

  onMinimapZoom(event) {
    if (this._syncing) return;
    this._syncing = true;
    // Only the zoom level, around the center of the view: d3 works out the position with the
    // place of the pointer in the minimap, which has other coordinates than the main view.
    const { main } = this.dashboard;
    const { k } = event.transform;
    const change = k / main.transform.k;
    const transform = d3.zoomIdentity
      .translate(main.transform.x * change, main.transform.y * change)
      .scale(k);
    main.transform.k = transform.k;
    main.transform.x = transform.x;
    main.transform.y = transform.y;
    main.container.attr('transform', transform);
    main.svg.call(main.zoom.transform, transform);
    if (this.dashboard.minimap?.active) {
      this.dashboard.minimap.scheduleUpdate(transform);
    }
    this._syncing = false;
  }

  handleLayoutChange() {
    const isInitial = !this.lastContentBounds;
    const initialPhase = (this.dashboard?._displayChangeCount || 0) < 3;
    const oldBounds = this.lastContentBounds || this.dashboard.getContentBBox();
    const oldTransform = { ...(this.dashboard.main.transform || { k: 1, x: 0, y: 0 }) };
    // The new graph is drawn now, also when this is the end of the loading.
    const drawn = this.dashboard.getContentBBox();
    const { fitTransform, bounds } = this.recomputeBaselineFit(drawn, this.dashboard.getRootBBox());

    // An animation to the whole graph follows the new baseline by itself.
    if (!isInitial && this.animation?.toWholeGraph) return;

    // Detect significant content size changes (e.g., collapse/expand)
    // During an animation, since the last layout change before it: small changes can add up.
    const comparedBounds = this.animation?.bounds || oldBounds;
    const boundsChanged = comparedBounds && bounds && sizeDiffers(comparedBounds, bounds, 0.3);

    // Setting the view would stop an animation halfway. It may go on, unless the view has to
    // go to the whole graph: after a large change, or any change while loading.
    if (this.animation && !isInitial && !boundsChanged) {
      if (!initialPhase || !sizeDiffers(comparedBounds, bounds, 0.001)) return;
    }

    let target;
    if (isInitial || initialPhase) {
      if (boundsChanged && !isInitial) {
        target = fitTransform;
      } else if (
        isInitial &&
        this.dashboard.data?.settings?.zoomToRoot &&
        this.dashboard.main?.root
      ) {
        this.dashboard._shouldZoomToRootOnInit = true;
        target = fitTransform;
      } else {
        target = fitTransform;
      }
    } else if (boundsChanged) {
      target = fitTransform;
    } else {
      target = this.preserveKAndRecenter(oldTransform, oldBounds, bounds);
    }

    this.applyTransform(target, { animate: false });

    if (this.dashboard._shouldZoomToRootOnInit) {
      this.dashboard._shouldZoomToRootOnInit = false;
      setTimeout(() => this.dashboard.zoomToRootAfterLoading(), 100);
    }
  }

  zoomReset() {
    this.animateToFit(750);
    this.dashboard.main.scale = 1;
  }

  zoomIn() {
    this.animateView(750, this.dashboard.main.zoom.scaleBy, 1.2);
    this.dashboard.main.scale = (this.dashboard.main.scale || 1) * 1.2;
  }

  zoomOut() {
    this.animateView(750, this.dashboard.main.zoom.scaleBy, 0.8);
    this.dashboard.main.scale = (this.dashboard.main.scale || 1) * 0.8;
  }

  expandToMinimumTarget(bbox, k = this.dashboard.main.transform.k || 1) {
    const z = this.zoomSettings;
    const token = z.minTargetBBoxPx || { w: 24, h: 24 };
    const wMin = Math.max(0, token.w || 0);
    const hMin = Math.max(0, token.h || 0);
    if (wMin === 0 || hMin === 0) return bbox;
    const minWorldW = wMin / k;
    const minWorldH = hMin / k;
    const cx = bbox.x + bbox.width / 2;
    const cy = bbox.y + bbox.height / 2;
    const w = Math.max(bbox.width, minWorldW);
    const h = Math.max(bbox.height, minWorldH);
    return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
  }

  zoomToBoundingBox(bbox, { animate = true, duration = 500, enforceMinimumTarget = true } = {}) {
    const targetBounds = enforceMinimumTarget ? this.expandToMinimumTarget(bbox) : bbox;
    const { fitTransform } = this.computeFit(targetBounds);
    const content = animate && this.getGraphBounds();
    if (content && isSameView(fitTransform, this.computeFit(content).fitTransform)) {
      this.animateToFit(duration);
    } else {
      this.applyTransform(fitTransform, { animate, duration });
    }
  }
}

export default ZoomManager;
