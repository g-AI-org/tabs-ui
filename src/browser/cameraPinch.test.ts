// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { CAMERA_PINCH_CLASS, trackPageViewport, VIEWPORT_INSET_BOTTOM_PROPERTY } from "./viewportInsets.js";

function setup({ scale = 1, fine = true, cameraPinch = true } = {}) {
  const viewport = Object.assign(new EventTarget(), { height: 720, scale, offsetLeft: 0, offsetTop: 0 });
  const listen = vi.spyOn(viewport, "addEventListener");
  const height = vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(800);
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: fine && query === "(pointer: fine)" }));
  const handle = trackPageViewport(window, { cameraPinch });
  afterEachCleanup = handle.dispose;
  return { viewport, height, listen, handle };
}

function wheel(ctrlKey: boolean, cancelable = true): WheelEvent {
  const event = new WheelEvent("wheel", { ctrlKey, deltaY: -10, bubbles: true, cancelable });
  document.body.dispatchEvent(event);
  return event;
}

let afterEachCleanup: (() => void) | undefined;
afterEach(() => {
  afterEachCleanup?.();
  afterEachCleanup = undefined;
  Reflect.deleteProperty(window, "GestureEvent");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("trackPageViewport camera pinch", () => {
  it("leaves a pinch available to document forwarding, then cancels only unclaimed zoom", () => {
    const { handle } = setup();
    const forwarded = vi.fn();
    document.addEventListener("wheel", event => {
      if (!event.defaultPrevented) forwarded(event.deltaY);
    }, { once: true });
    expect(wheel(true).defaultPrevented).toBe(true);
    expect(forwarded).toHaveBeenCalledExactlyOnceWith(-10);
    expect(wheel(false).defaultPrevented).toBe(false);
    expect(wheel(true, false).defaultPrevented).toBe(false);
    handle.dispose();
    expect(wheel(true).defaultPrevented).toBe(false);
  });

  it("cancels unclaimed Safari gesture zoom only when GestureEvent is supported", () => {
    const windowListen = vi.spyOn(window, "addEventListener");
    const nonSafari = setup();
    expect(windowListen.mock.calls.map(([type]) => type).sort()).toEqual(["orientationchange", "wheel"]);
    nonSafari.handle.dispose();
    windowListen.mockClear();

    Object.defineProperty(window, "GestureEvent", { configurable: true, value: Event });
    const { handle } = setup();
    expect(windowListen.mock.calls.map(([type]) => type).sort()).toEqual(["gesturechange", "gesturestart", "orientationchange", "wheel"]);
    const forwarded = vi.fn();
    document.addEventListener("gesturestart", event => {
      if (!event.defaultPrevented) forwarded(event.type);
    }, { once: true });
    const start = new Event("gesturestart", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(start);
    expect(start.defaultPrevented).toBe(true);
    expect(forwarded).toHaveBeenCalledExactlyOnceWith("gesturestart");

    const change = new Event("gesturechange", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(change);
    expect(change.defaultPrevented).toBe(true);

    handle.dispose();
    const afterDispose = new Event("gesturestart", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(afterDispose);
    expect(afterDispose.defaultPrevented).toBe(false);
  });

  it("fits an off-centre pinch without a wheel event and restores the toolbar inset at 1×", () => {
    const { viewport, height } = setup();
    const { style, classList } = document.body;
    const inset = () => document.documentElement.style.getPropertyValue(VIEWPORT_INSET_BOTTOM_PROPERTY);
    expect(inset()).toBe("80px");
    expect(height).toHaveBeenCalledOnce();
    Object.assign(viewport, { scale: 2, offsetLeft: 215, offsetTop: 120 });
    viewport.dispatchEvent(new Event("resize"));
    expect(inset()).toBe("0px");
    expect(classList.contains(CAMERA_PINCH_CLASS)).toBe(true);
    expect(style.getPropertyValue("--ui-pinch-scale")).toBe("2");
    expect(style.getPropertyValue("--ui-pinch-x")).toBe("215px");
    expect(style.getPropertyValue("--ui-pinch-y")).toBe("120px");
    expect(height).toHaveBeenCalledOnce();

    Object.assign(viewport, { scale: 1, offsetLeft: 0, offsetTop: 0 });
    viewport.dispatchEvent(new Event("resize"));
    expect(inset()).toBe("80px");
    expect(classList.contains(CAMERA_PINCH_CLASS)).toBe(false);
    for (const key of ["x", "y", "scale"]) expect(style.getPropertyValue(`--ui-pinch-${key}`)).toBe("");
  });

  it("ignores rounding noise near 1× and non-finite viewport values", () => {
    const { viewport } = setup();
    for (const scale of [1.0005, Number.NaN, Number.POSITIVE_INFINITY]) {
      viewport.scale = scale;
      viewport.dispatchEvent(new Event("resize"));
      expect(document.body.classList.contains(CAMERA_PINCH_CLASS)).toBe(false);
      expect(document.body.style.getPropertyValue("--ui-pinch-scale")).toBe("");
    }
    Object.assign(viewport, { scale: 2, offsetLeft: Number.NaN, offsetTop: Number.POSITIVE_INFINITY });
    viewport.dispatchEvent(new Event("resize"));
    expect(document.body.classList.contains(CAMERA_PINCH_CLASS)).toBe(true);
    expect(document.body.style.getPropertyValue("--ui-pinch-scale")).toBe("2");
    expect(document.body.style.getPropertyValue("--ui-pinch-x")).toBe("");
    expect(document.body.style.getPropertyValue("--ui-pinch-y")).toBe("");
  });

  it("uses one listener per viewport event and writes only changed coordinates", () => {
    const { viewport, listen, height, handle } = setup({ scale: 1.25 });
    expect(listen.mock.calls.map(([type]) => type).sort()).toEqual(["resize", "scroll"]);
    const { style } = document.body;
    expect(style.getPropertyValue("--ui-pinch-scale")).toBe("1.25");
    const write = vi.spyOn(style, "setProperty");
    viewport.offsetLeft = 35.5;
    viewport.dispatchEvent(new Event("scroll"));
    viewport.dispatchEvent(new Event("resize"));
    handle.refresh();
    expect(write).toHaveBeenCalledExactlyOnceWith("--ui-pinch-x", "35.5px");
    expect(height).not.toHaveBeenCalled();
    handle.dispose();
    viewport.dispatchEvent(new Event("scroll"));
    handle.refresh();
    expect(document.body.classList.contains(CAMERA_PINCH_CLASS)).toBe(false);
    expect(style.getPropertyValue("--ui-pinch-scale")).toBe("");
    expect(write).toHaveBeenCalledOnce();
  });

  it("toggles camera pinch cleanly without reattaching viewport observers", () => {
    const { viewport, listen, handle } = setup({ cameraPinch: false });
    expect(listen).toHaveBeenCalledTimes(2);
    expect(wheel(true).defaultPrevented).toBe(false);

    Object.assign(viewport, { scale: 2, offsetLeft: 40, offsetTop: 20 });
    viewport.dispatchEvent(new Event("resize"));
    expect(document.body.classList.contains(CAMERA_PINCH_CLASS)).toBe(false);

    handle.setCameraPinch(true);
    expect(listen).toHaveBeenCalledTimes(2);
    expect(wheel(true).defaultPrevented).toBe(true);
    expect(document.body.classList.contains(CAMERA_PINCH_CLASS)).toBe(true);
    expect(document.body.style.getPropertyValue("--ui-pinch-x")).toBe("40px");

    // Repeated enable is a no-op.
    handle.setCameraPinch(true);
    expect(document.body.classList.contains(CAMERA_PINCH_CLASS)).toBe(true);

    // Disabling restores browser zoom while keeping bottom-inset observation active.
    handle.setCameraPinch(false);
    expect(wheel(true).defaultPrevented).toBe(false);
    expect(document.body.classList.contains(CAMERA_PINCH_CLASS)).toBe(false);
    expect(document.body.style.getPropertyValue("--ui-pinch-scale")).toBe("");

    Object.assign(viewport, { scale: 1, height: 700, offsetTop: 0 });
    viewport.dispatchEvent(new Event("resize"));
    expect(document.documentElement.style.getPropertyValue(VIEWPORT_INSET_BOTTOM_PROPERTY)).toBe("100px");

    handle.dispose();
    handle.setCameraPinch(true);
    expect(wheel(true).defaultPrevented).toBe(false);
  });

  it.each([{ fine: false }, { cameraPinch: false }])("preserves browser zoom with %o", options => {
    setup({ ...options, scale: 2 });
    expect(document.body.classList.contains(CAMERA_PINCH_CLASS)).toBe(false);
    expect(wheel(true).defaultPrevented).toBe(false);
  });

  it("allows full-screen camera hosts to protect coarse pointers through a stalled pinch", () => {
    const { viewport, handle } = setup({ fine: false });
    handle.dispose();
    const full = trackPageViewport(window, { cameraPinch: "all-pointers" });
    afterEachCleanup = full.dispose;
    Object.assign(viewport, { scale: 1.75, offsetTop: 80 });
    viewport.dispatchEvent(new Event("resize"));
    expect(document.body.classList.contains(CAMERA_PINCH_CLASS)).toBe(true);
    expect(wheel(true).defaultPrevented).toBe(true);
    full.setCameraPinch(false);
    expect(wheel(true).defaultPrevented).toBe(false);
    full.setCameraPinch(true);
    expect(wheel(true).defaultPrevented).toBe(true);
  });
});
