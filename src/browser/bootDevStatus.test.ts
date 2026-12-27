// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installBootTerminal } from "./bootTerminal.js";
import { installBootDevStatus, type BootDevConfig, type BootDevSnapshot } from "./bootDevStatus.js";

function snap(overrides: Partial<BootDevSnapshot> = {}): BootDevSnapshot {
  return {
    phase: "scanning",
    message: "scanning project dependencies",
    reason: "Vite is scanning imports across the workspace so dependencies can be bundled.",
    elapsedMs: 400,
    progress: 0.2,
    discoveredCount: 0,
    optimizedCount: 0,
    transformedCount: 0,
    error: null,
    ...overrides,
  };
}

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  readonly url: string;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  emit(data: BootDevSnapshot): void {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
  fail(): void {
    this.onerror?.();
  }
  close(): void {
    this.closed = true;
  }
}

function setup(config: Partial<BootDevConfig> = {}, storage = new Map<string, string>()) {
  FakeEventSource.instances = [];
  const waiting = config.waiting ?? true;
  document.body.innerHTML = `<div id="foss-earth-boot"><p class="fe-boot__title">FOSS Earth</p>`
    + `<ol><li data-id="${waiting ? "dev" : "download"}" data-tone="info">${waiting ? "Waiting for dev server…" : "Downloading the app…"}</li></ol>`
    + `<div class="fe-boot__bar" role="progressbar" aria-valuenow="0"${waiting ? " data-busy" : ""}><span></span></div></div>`;
  let clock = 100;
  const timers = new Map<number, { fn: () => void; interval: number | null; next: number }>();
  let nextTimer = 1;
  const reload = vi.fn();
  const fetchMock = vi.fn();
  const listeners = new Map<string, ((event: Event) => void)[]>();

  const view = {
    document,
    location: { href: "https://localhost:3600/app/", origin: "https://localhost:3600", pathname: "/app/", reload },
    localStorage: { getItem: () => null, setItem: () => undefined },
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
    },
    HTMLScriptElement: window.HTMLScriptElement,
    EventSource: FakeEventSource,
    fetch: fetchMock,
    performance: { now: () => clock, getEntriesByType: () => [], getEntriesByName: () => [], mark: () => undefined },
    setTimeout(fn: () => void, ms = 0) {
      const id = nextTimer++;
      timers.set(id, { fn, interval: null, next: clock + ms });
      return id;
    },
    setInterval(fn: () => void, ms = 0) {
      const id = nextTimer++;
      timers.set(id, { fn, interval: ms, next: clock + ms });
      return id;
    },
    clearInterval(id: number) { timers.delete(id); },
    addEventListener(type: string, fn: (event: Event) => void) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
  } as unknown as Window & typeof globalThis;

  const drain = async (): Promise<void> => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  const flush = (advanceMs = 0): void => {
    clock += advanceMs;
    for (let guard = 0; guard < 20; guard++) {
      const due = [...timers.entries()].filter(([, t]) => t.next <= clock);
      if (due.length === 0) break;
      for (const [id, timer] of due) {
        if (!timers.has(id)) continue;
        if (timer.interval === null) timers.delete(id);
        else timer.next = clock + timer.interval;
        timer.fn();
      }
    }
  };

  const control = installBootTerminal(view, null);
  installBootDevStatus(view, control, {
    statusUrl: "/app/__foss-earth/dev-status",
    streamUrl: "/app/__foss-earth/dev-status/stream",
    waiting,
    deferredModules: waiting ? [{ src: "/app/src/main.tsx" }] : undefined,
    initial: waiting ? snap() : snap({ phase: "ready", progress: 0.8 }),
    ...config,
  });
  flush(0);

  const root = document.getElementById("foss-earth-boot")!;
  const bar = root.querySelector<HTMLElement>(".fe-boot__bar")!;
  const lines = () => [...root.querySelectorAll<HTMLElement>("li")].map(li => [li.dataset.id, li.dataset.tone, li.textContent]);
  const note = () => root.querySelector<HTMLElement>(".fe-boot__note")?.textContent ?? "";
  const progress = () => Number(bar.getAttribute("aria-valuenow"));
  const dispatchModuleError = (source: string | HTMLScriptElement = "/app/src/main.tsx") => {
    const script = typeof source === "string" ? document.createElement("script") : source;
    if (typeof source === "string") {
      script.type = "module";
      script.setAttribute("src", source);
      document.body.append(script);
    }
    const event = new Event("error");
    Object.defineProperty(event, "target", { value: script });
    for (const fn of listeners.get("error") ?? []) fn(event);
  };

  return { root, bar, lines, note, progress, flush, drain, reload, fetchMock, dispatchModuleError, control: control! };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("bootDevStatus", () => {
  it("shows dev-server phases and progress while waiting, then launches deferred modules when ready", () => {
    const t = setup();
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(t.lines()).toEqual([["dev", "info", "Waiting for dev server: scanning project dependencies (0.4 s)"]]);
    expect(t.note()).toContain("Vite is scanning imports");
    expect(t.bar.hasAttribute("data-busy")).toBe(true);
    expect(t.progress()).toBeGreaterThan(0);

    FakeEventSource.instances[0]!.emit(snap({
      phase: "bundling",
      message: "pre-bundling 38 dependencies",
      reason: "Vite is pre-bundling third-party dependencies for the browser.",
      elapsedMs: 1800,
      progress: 0.6,
      discoveredCount: 38,
    }));
    t.flush(0);
    expect(t.lines()).toEqual([["dev", "info", "Waiting for dev server: pre-bundling 38 dependencies (1.8 s)"]]);
    expect(t.note()).toContain("pre-bundling third-party dependencies");
    expect(t.progress()).toBeGreaterThan(20);

    FakeEventSource.instances[0]!.emit(snap({
      phase: "ready",
      message: "Dev server ready",
      reason: "Loading app modules from the dev server…",
      elapsedMs: 2600,
      progress: 0.8,
      optimizedCount: 38,
    }));
    t.flush(0);
    expect(FakeEventSource.instances[0]!.closed).toBe(true);
    expect(t.lines()).toEqual([
      ["dev", "success", "Dev server ready (38 dependencies prepared in 2.6 s)"],
      ["download", "info", "Loading app modules from dev server…"],
    ]);
    expect(t.note()).toBe("");
    const injected = [...document.body.querySelectorAll<HTMLScriptElement>('script[type="module"]')].map(s => s.getAttribute("src"));
    expect(injected).toEqual(["/app/src/main.tsx"]);
  });

  it("preserves optional modules through deferral and reserves recovery for the app", async () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    const t = setup({ deferredModules: [
      { src: "/app/headset.ts", optional: "Headset emulator" },
      { src: "/app/src/main.tsx" },
      { src: "/app/bridge.ts", optional: "Agent bridge", async: true },
    ] });
    FakeEventSource.instances[0]!.emit(snap({ phase: "ready" }));
    const [headset, main, bridge] = document.querySelectorAll<HTMLScriptElement>('script[type="module"]');
    expect(headset!.async).toBe(false);
    expect(bridge!.async).toBe(true);
    t.dispatchModuleError(bridge!);
    t.dispatchModuleError(headset!);
    await t.drain();
    expect(report).toHaveBeenCalledTimes(2);
    expect(t.fetchMock).not.toHaveBeenCalled();
    expect(t.reload).not.toHaveBeenCalled();
    expect(t.control.isFailed()).toBe(false);
    expect(t.control.isDownloadEnded()).toBe(false);

    t.fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => snap({ phase: "ready" }) })
      .mockResolvedValueOnce({ ok: false, status: 500 });
    t.dispatchModuleError(main!);
    await t.drain();
    expect(t.control.isFailed()).toBe(true);
    expect(t.lines().at(-1)?.[2]).toContain("/app/src/main.tsx (HTTP 500)");
  });

  it("falls back to JSON polling if the SSE stream errors", async () => {
    const t = setup();
    t.fetchMock.mockResolvedValueOnce({ ok: true, json: async () => snap({ phase: "ready", optimizedCount: 12, elapsedMs: 1200 }) });
    FakeEventSource.instances[0]!.fail();
    await t.drain();
    t.flush(0);
    expect(t.fetchMock).toHaveBeenCalledWith("/app/__foss-earth/dev-status", { cache: "no-store" });
    expect(document.body.querySelector('script[type="module"][src="/app/src/main.tsx"]')).not.toBeNull();
  });

  it("recovers automatically when a module fails while the dev server is optimizing", async () => {
    const t = setup({ waiting: false });
    t.fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => snap({ phase: "reoptimizing", message: "updating dependency cache (2 new)", elapsedMs: 500, progress: 0.55 }),
    });
    t.dispatchModuleError("/app/src/main.tsx");
    await t.drain();
    t.flush(0);
    expect(t.root.hasAttribute("data-failed")).toBe(false);
    expect(t.bar.hasAttribute("data-busy")).toBe(true);
    expect(t.lines().at(-1)?.[2]).toContain("updating dependency cache");
    FakeEventSource.instances.at(-1)!.emit(snap({ phase: "ready", optimizedCount: 38 }));
    t.flush(0);
    expect(t.reload).toHaveBeenCalledOnce();
  });

  it("reloads automatically on HTTP 504 Outdated Optimize Dep within retry budget", async () => {
    const t = setup({ waiting: false });
    t.fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => snap({ phase: "ready", optimizedCount: 38 }) })
      .mockResolvedValueOnce({ ok: false, status: 504, statusText: "Outdated Optimize Dep" });
    t.dispatchModuleError("/app/src/main.tsx");
    await t.drain();
    expect(t.reload).toHaveBeenCalledOnce();
    expect(t.root.hasAttribute("data-failed")).toBe(false);
  });

  it("surfaces the real server error when a module fails with HTTP 500", async () => {
    const t = setup({ waiting: false });
    t.fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => snap({ phase: "ready", error: "Failed to resolve import \"missing-pkg\" from src/main.tsx" }) })
      .mockResolvedValueOnce({ ok: false, status: 500, statusText: "Internal Server Error" });
    t.dispatchModuleError("/app/src/main.tsx");
    await t.drain();
    expect(t.root.hasAttribute("data-failed")).toBe(true);
    expect(t.lines().at(-1)?.[2]).toContain("HTTP 500");
    expect(t.lines().at(-1)?.[2]).toContain("missing-pkg");
    expect(t.reload).not.toHaveBeenCalled();
  });

  it("limits retries when the app script is blocked but the dev server stays reachable", async () => {
    const storage = new Map<string, string>();
    const blockedStart = async () => {
      const t = setup({ waiting: false }, storage);
      const online = { ok: true, json: async () => snap({ phase: "ready" }) };
      t.fetchMock.mockResolvedValueOnce(online).mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(online);
      t.dispatchModuleError();
      await t.drain();
      t.flush(150);
      await t.drain();
      t.flush(250);
      return t;
    };
    expect((await blockedStart()).reload).toHaveBeenCalledOnce();
    const second = await blockedStart();
    expect(second.reload).not.toHaveBeenCalled();
    expect(second.control.isFailed()).toBe(true);
    expect(second.lines().at(-1)?.[2]).toContain("/app/src/main.tsx failed to load");
  });

  it("waits and reloads automatically if the dev server is temporarily unreachable", async () => {
    const t = setup({ waiting: false });
    t.fetchMock
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ ok: true, json: async () => snap({ phase: "ready", optimizedCount: 38 }) });
    t.dispatchModuleError("/app/src/main.tsx");
    await t.drain();
    expect(t.root.hasAttribute("data-failed")).toBe(false);
    expect(t.lines().at(-1)?.[2]).toContain("Dev server is not responding");
    expect(t.bar.hasAttribute("data-busy")).toBe(true);
    t.flush(1000);
    await t.drain();
    expect(t.reload).toHaveBeenCalledOnce();
  });
});
