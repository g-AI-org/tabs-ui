export const CAMERA_PINCH_CLASS = "ui-camera-pinch";
const PINCH_X_PROPERTY = "--ui-pinch-x";
const PINCH_Y_PROPERTY = "--ui-pinch-y";
const PINCH_SCALE_PROPERTY = "--ui-pinch-scale";
/** Ignore floating-point rounding near 1× so ordinary browser zoom never triggers recovery. */
const PINCH_SCALE_THRESHOLD = 1.001;
const NON_PASSIVE: AddEventListenerOptions = { passive: false };

// The canvas and document get first use of a trackpad pinch, including gestures
// forwarded from the HUD. Cancel any remaining browser zoom at the window.
function preventPageZoom(event: WheelEvent): void {
  if ((event.ctrlKey || event.metaKey) && event.cancelable && !event.defaultPrevented) event.preventDefault();
}

// Safari emits GestureEvents instead of Ctrl+wheel for macOS trackpad pinches.
function preventGestureZoom(event: Event): void {
  if (event.cancelable && !event.defaultPrevented) event.preventDefault();
}

export function isPinchZoomed(scale: number): boolean {
  return Number.isFinite(scale) && scale > PINCH_SCALE_THRESHOLD;
}

export interface CameraPinchGuard {
  fit(scale: number, left: number, top: number): void;
  reset(): void;
  dispose(): void;
}

/**
 * Prevents unclaimed trackpad pinch zoom at the window and, when Gecko zooms
 * before a stalled page can respond (bug 1866028), keeps the whole page fitted
 * to the visual viewport until the browser returns to 1× scale.
 */
export function guardCameraPinch(view: Window): CameraPinchGuard {
  const body = view.document.body;
  const style = body?.style ?? null;
  const safariGestures = "GestureEvent" in view;
  let active = false, disposed = false;
  let scale = 1, x = 0, y = 0;

  function fit(nextScale: number, nextLeft: number, nextTop: number): void {
    if (!body || !style) return;
    const left = Number.isFinite(nextLeft) ? nextLeft : 0;
    const top = Number.isFinite(nextTop) ? nextTop : 0;
    if (nextScale !== scale) {
      scale = nextScale;
      style.setProperty(PINCH_SCALE_PROPERTY, String(nextScale));
    }
    if (left !== x) {
      x = left;
      style.setProperty(PINCH_X_PROPERTY, `${left}px`);
    }
    if (top !== y) {
      y = top;
      style.setProperty(PINCH_Y_PROPERTY, `${top}px`);
    }
    if (!active) {
      active = true;
      body.classList.add(CAMERA_PINCH_CLASS);
    }
  }

  function reset(): void {
    if (!active || !body || !style) return;
    active = false;
    scale = 1;
    x = 0;
    y = 0;
    body.classList.remove(CAMERA_PINCH_CLASS);
    style.removeProperty(PINCH_X_PROPERTY);
    style.removeProperty(PINCH_Y_PROPERTY);
    style.removeProperty(PINCH_SCALE_PROPERTY);
  }

  view.addEventListener("wheel", preventPageZoom, NON_PASSIVE);
  if (safariGestures) {
    view.addEventListener("gesturestart", preventGestureZoom, NON_PASSIVE);
    view.addEventListener("gesturechange", preventGestureZoom, NON_PASSIVE);
  }

  return {
    fit,
    reset,
    dispose() {
      if (disposed) return;
      disposed = true;
      view.removeEventListener("wheel", preventPageZoom);
      if (safariGestures) {
        view.removeEventListener("gesturestart", preventGestureZoom);
        view.removeEventListener("gesturechange", preventGestureZoom);
      }
      reset();
    },
  };
}
