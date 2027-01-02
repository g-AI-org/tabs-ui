import { CAMERA_PINCH_CLASS, guardCameraPinch, isPinchZoomed, type CameraPinchGuard } from "./cameraPinch.js";

export { CAMERA_PINCH_CLASS };

/** Browser chrome inset observation. The host supplies its target and view. */
export const VIEWPORT_INSET_BOTTOM_PROPERTY = "--foss-inset-bottom";

/** Existing keyboard cap and pinch rounding guard; units are CSS px and fractions. */
export const DEFAULT_VIEWPORT_INSET_POLICY = Object.freeze({ maxInsetPx: 200, maxInsetFraction: 0.25, scaleTolerance: 0.05 });
export interface ViewportInsetPolicy { maxInsetPx: number; maxInsetFraction: number; scaleTolerance: number }
export interface ViewportInsetsHandle { refresh(): void; dispose(): void }
export interface PageViewportOptions {
  /** True protects trackpads. Full-page maps with touch controls can also opt in on coarse pointers. */
  cameraPinch?: boolean | "all-pointers";
  policy?: Readonly<ViewportInsetPolicy>;
}
export interface PageViewportHandle extends ViewportInsetsHandle {
  /** Enable or release camera pinch protection without reattaching viewport observers. */
  setCameraPinch(enabled: boolean): void;
}
export type ViewportInsetsView = Pick<Window, "visualViewport" | "addEventListener" | "removeEventListener">;

const PASSIVE: AddEventListenerOptions = { passive: true };

function validatePolicy(policy: Readonly<ViewportInsetPolicy>): void {
  if (!Number.isFinite(policy.maxInsetPx) || policy.maxInsetPx < 0 || !Number.isFinite(policy.maxInsetFraction) || policy.maxInsetFraction < 0 || policy.maxInsetFraction > 1 || !Number.isFinite(policy.scaleTolerance) || policy.scaleTolerance < 0) {
    throw new RangeError("Viewport inset policy needs nonnegative finite CSS pixels/tolerance and a fraction in [0,1].");
  }
}

/** Observe browser chrome without changing how a host handles gestures. */
export function trackViewportInsets(target: HTMLElement, view: ViewportInsetsView, policy: Readonly<ViewportInsetPolicy> = DEFAULT_VIEWPORT_INSET_POLICY): ViewportInsetsHandle {
  validatePolicy(policy);
  return observeViewport(target, view, policy);
}

/**
 * Observe a full-page host's visual viewport with a single listener set.
 * Opt into `cameraPinch` where the camera owns trackpad zoom. Touch-first
 * devices keep ordinary browser gestures unless the host requests all pointers.
 */
export function trackPageViewport(view: Window, options: PageViewportOptions = {}): PageViewportHandle {
  const policy = options.policy ?? DEFAULT_VIEWPORT_INSET_POLICY;
  validatePolicy(policy);
  const supportsPinchGuard = (): boolean => options.cameraPinch === "all-pointers"
    || Boolean(view.matchMedia?.("(pointer: fine)").matches);
  let pinch: CameraPinchGuard | undefined = options.cameraPinch && supportsPinchGuard() ? guardCameraPinch(view) : undefined;
  let disposed = false;
  const handle = observeViewport(view.document.documentElement, view, policy, () => pinch);
  return {
    refresh: handle.refresh,
    setCameraPinch(enabled: boolean): void {
      if (disposed) return;
      if (enabled) {
        if (pinch || !supportsPinchGuard()) return;
        pinch = guardCameraPinch(view);
        handle.refresh();
      } else {
        if (!pinch) return;
        pinch.dispose();
        pinch = undefined;
        handle.refresh();
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      pinch?.dispose();
      pinch = undefined;
      handle.dispose();
    },
  };
}

function observeViewport(
  target: HTMLElement,
  view: ViewportInsetsView,
  policy: Readonly<ViewportInsetPolicy>,
  getPinch?: () => CameraPinchGuard | undefined,
): ViewportInsetsHandle {
  const viewport = view.visualViewport;
  let lastApplied: number | null = null, disposed = false;
  const refresh = (): void => {
    if (disposed) return;
    const scale = viewport?.scale ?? 1;
    const pinch = getPinch?.();
    let inset = 0;
    if (pinch && viewport && isPinchZoomed(scale)) {
      pinch.fit(scale, viewport.offsetLeft, viewport.offsetTop);
    } else {
      if (viewport && Math.abs(scale - 1) <= policy.scaleTolerance) {
        const height = target.clientHeight;
        if (height > 0) {
          const covered = height - viewport.height - viewport.offsetTop;
          if (covered > 0) {
            inset = Math.min(Math.round(covered), Math.min(policy.maxInsetPx, height * policy.maxInsetFraction));
          }
        }
      }
      pinch?.reset();
    }
    if (inset === lastApplied) return;
    lastApplied = inset;
    target.style.setProperty(VIEWPORT_INSET_BOTTOM_PROPERTY, `${inset}px`);
  };
  refresh();
  viewport?.addEventListener("resize", refresh, PASSIVE);
  viewport?.addEventListener("scroll", refresh, PASSIVE);
  view.addEventListener("orientationchange", refresh, PASSIVE);
  return {
    refresh,
    dispose() {
      if (disposed) return;
      disposed = true;
      viewport?.removeEventListener("resize", refresh);
      viewport?.removeEventListener("scroll", refresh);
      view.removeEventListener("orientationchange", refresh);
      target.style.removeProperty(VIEWPORT_INSET_BOTTOM_PROPERTY);
    },
  };
}
