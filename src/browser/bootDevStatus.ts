/**
 * Dev-server startup monitor for the boot terminal (bootTerminal.ts).
 * `bootTerminal()` in vite/index.mjs inlines this file ONLY on the Vite dev
 * server (never in production builds). While Vite scans or pre-bundles
 * dependencies, the terminal explains why the app is waiting, animates its
 * loading bar, starts deferred app modules once Vite is ready, and recovers
 * cleanly if a module request hits a transient dev-server reload or 504.
 *
 * This file must stay free of runtime imports so it can be inlined into HTML.
 */
import type { BootTerminalControl } from "./bootTerminal.js";

export type BootDevPhase = "initializing" | "scanning" | "bundling" | "reoptimizing" | "ready";

export interface BootDevSnapshot {
  phase: BootDevPhase;
  message: string;
  reason: string;
  elapsedMs: number;
  progress: number;
  discoveredCount: number;
  optimizedCount: number;
  transformedCount: number;
  error: string | null;
}

export interface BootDevConfig {
  statusUrl: string;
  streamUrl: string;
  waiting: boolean;
  deferredModules?: { src: string; optional?: string; async?: boolean }[];
  initial?: BootDevSnapshot;
}

const RELOAD_KEY = "foss-earth.boot.dev-reload";
const RELOAD_WINDOW_MS = 15_000;
const MAX_AUTO_RELOADS = 2;
const MODULE_TEXT_EVERY_MS = 500;

function formatDevSeconds(ms: number): string {
  return `${Math.max(0.1, ms / 1000).toFixed(1)} s`;
}

function devPhaseCeiling(phase: BootDevPhase): number {
  if (phase === "initializing") return 0.14;
  if (phase === "scanning") return 0.42;
  if (phase === "bundling" || phase === "reoptimizing") return 0.78;
  return 0.82;
}

function claimReloadBudget(view: Window & typeof globalThis, maxAttempts = MAX_AUTO_RELOADS): boolean {
  try {
    const now = Date.now();
    const raw = JSON.parse(view.sessionStorage.getItem(RELOAD_KEY) ?? "null") as { at?: number; count?: number } | null;
    const withinWindow = raw && typeof raw.at === "number" && now - raw.at < RELOAD_WINDOW_MS;
    const count = withinWindow && typeof raw.count === "number" ? raw.count : 0;
    if (count >= maxAttempts) return false;
    view.sessionStorage.setItem(RELOAD_KEY, JSON.stringify({ at: withinWindow ? raw!.at : now, count: count + 1 }));
    return true;
  } catch {
    return false;
  }
}

function scriptDisplayPath(src: string, baseHref: string): string {
  try {
    return new URL(src, baseHref).pathname;
  } catch {
    return src || "app module";
  }
}

/** Runs from the dev server's HTML, right after `installBootTerminal`. */
export function installBootDevStatus(
  view: Window & typeof globalThis,
  control: BootTerminalControl | null,
  config: BootDevConfig,
): void {
  if (!control) return;
  const document = view.document;
  const performance = view.performance;
  const startedAt = performance.now();
  let stopped = false;
  let stream: EventSource | null = null;
  let pollTimer: number | null = null;
  let tickTimer: number | null = null;
  let resourceObserver: PerformanceObserver | null = null;
  let recovering = false;
  let launched = !config.waiting;
  let lastSnap: BootDevSnapshot = config.initial ?? {
    phase: config.waiting ? "scanning" : "ready",
    message: config.waiting ? "scanning project dependencies" : "Dev server ready",
    reason: config.waiting
      ? "The dev server is preparing dependencies before the app can start."
      : "Loading app modules from the dev server…",
    elapsedMs: 0,
    progress: config.waiting ? 0.08 : 0.05,
    discoveredCount: 0,
    optimizedCount: 0,
    transformedCount: 0,
    error: null,
  };
  let visualProgress = Math.max(0.06, lastSnap.progress);

  const isDone = (): boolean => stopped || control.isFinished() || control.isFailed();

  const stopNetworkWatch = (): void => {
    if (stream) {
      stream.close();
      stream = null;
    }
    if (pollTimer !== null) {
      view.clearInterval(pollTimer);
      pollTimer = null;
    }
    if (tickTimer !== null) {
      view.clearInterval(tickTimer);
      tickTimer = null;
    }
  };

  const stopAll = (): void => {
    stopped = true;
    stopNetworkWatch();
    if (resourceObserver) {
      resourceObserver.disconnect();
      resourceObserver = null;
    }
  };

  const renderWaiting = (snap: BootDevSnapshot, suffix = ""): void => {
    if (isDone()) return;
    const elapsed = Math.max(snap.elapsedMs, performance.now() - startedAt);
    visualProgress = Math.max(visualProgress, Math.min(devPhaseCeiling(snap.phase), snap.progress));
    control.setLine("dev", `Waiting for dev server: ${snap.message} (${formatDevSeconds(elapsed)})`, "info");
    control.setNote(`${snap.reason}${suffix}`);
    control.setProgress(visualProgress, true);
  };

  const fetchStatus = async (): Promise<BootDevSnapshot | null> => {
    try {
      const response = await view.fetch(config.statusUrl, { cache: "no-store" });
      if (!response.ok) return null;
      return await response.json() as BootDevSnapshot;
    } catch {
      return null;
    }
  };

  const watchUntilReady = (onReady: (snap: BootDevSnapshot) => void, noteSuffix = ""): void => {
    stopNetworkWatch();
    const handle = (snap: BootDevSnapshot): void => {
      if (isDone()) {
        stopAll();
        return;
      }
      lastSnap = snap;
      if (snap.phase === "ready") {
        stopNetworkWatch();
        onReady(snap);
        return;
      }
      renderWaiting(snap, noteSuffix);
    };

    const startPolling = (intervalMs: number): void => {
      if (pollTimer !== null || isDone()) return;
      const poll = (): void => {
        if (isDone()) {
          stopAll();
          return;
        }
        void fetchStatus().then(snap => {
          if (snap) handle(snap);
        });
      };
      poll();
      pollTimer = view.setInterval(poll, intervalMs);
    };

    tickTimer = view.setInterval(() => {
      if (isDone()) {
        stopAll();
        return;
      }
      if (lastSnap.phase !== "ready") {
        const ceiling = devPhaseCeiling(lastSnap.phase);
        visualProgress = Math.min(ceiling, visualProgress + (ceiling - visualProgress) * 0.12);
        renderWaiting(lastSnap, noteSuffix);
      }
    }, 250);

    if (typeof view.EventSource === "function") {
      try {
        const es = new view.EventSource(config.streamUrl);
        stream = es;
        es.onmessage = event => {
          try {
            handle(JSON.parse(event.data) as BootDevSnapshot);
          } catch { /* Ignore malformed event frames; polling fallback will recover. */ }
        };
        es.onerror = () => {
          if (stream === es) {
            es.close();
            stream = null;
          }
          startPolling(350);
        };
        return;
      } catch {
        // Fall back to JSON polling.
      }
    }
    startPolling(350);
  };

  const trackDevModules = (baseFraction: number): void => {
    if (isDone() || control.isDownloadEnded()) return;
    let count = 0;
    let lastTextAt = -Infinity;
    const seen = new Set<string>();
    const origin = view.location?.origin ?? "";
    const statusPath = scriptDisplayPath(config.statusUrl, view.location?.href ?? "http://localhost/");
    const streamPath = scriptDisplayPath(config.streamUrl, view.location?.href ?? "http://localhost/");

    const take = (entries: PerformanceEntryList): void => {
      if (isDone() || control.isDownloadEnded()) {
        stopAll();
        return;
      }
      let added = false;
      for (const entry of entries as PerformanceResourceTiming[]) {
        if (!entry.name || (origin && !entry.name.startsWith(origin))) continue;
        const pathname = scriptDisplayPath(entry.name, view.location?.href ?? "http://localhost/");
        if (pathname === statusPath || pathname === streamPath || seen.has(entry.name)) continue;
        seen.add(entry.name);
        count += 1;
        added = true;
      }
      if (!added) return;
      const moduleFraction = baseFraction + (0.95 - baseFraction) * (count / (count + 45));
      control.setProgress(moduleFraction, true);
      const now = performance.now();
      if (now - lastTextAt >= MODULE_TEXT_EVERY_MS && now - startedAt >= 300) {
        lastTextAt = now;
        control.setLine("download", `Loading app modules (${count} files)…`, "info");
      }
    };

    try {
      const observer = new view.PerformanceObserver(list => take(list.getEntries()));
      observer.observe({ type: "resource", buffered: true });
      resourceObserver = observer;
    } catch {
      // Without PerformanceObserver, the busy bar still animates until the app starts.
    }
    control.setProgress(Math.max(baseFraction, 0.08), true);
  };

  const launchDeferredModules = (snap: BootDevSnapshot): void => {
    if (launched || isDone()) return;
    launched = true;
    const elapsed = Math.max(snap.elapsedMs, performance.now() - startedAt);
    const summary = snap.optimizedCount > 0
      ? `Dev server ready (${snap.optimizedCount} dependencies prepared in ${formatDevSeconds(elapsed)})`
      : `Dev server ready in ${formatDevSeconds(elapsed)}`;
    control.setLine("dev", summary, "success");
    control.setNote("");
    control.setLine("download", "Loading app modules from dev server…", "info");
    control.setProgress(0.8, true);
    for (const module of config.deferredModules ?? []) {
      const script = document.createElement("script");
      script.type = "module";
      script.async = module.async ?? false;
      if (module.optional) script.dataset.bootOptional = module.optional;
      script.src = module.src;
      document.body.append(script);
    }
    trackDevModules(0.8);
  };

  const reloadNow = (): void => {
    stopAll();
    view.location.reload();
  };

  const waitForRestartAndReload = (): void => {
    stopNetworkWatch();
    control.setLine("dev", "Dev server is not responding — waiting for it to restart…", "warning");
    control.setNote("Start the dev server and this page will reload automatically.");
    control.setProgress(Math.max(visualProgress, 0.15), true);
    pollTimer = view.setInterval(() => {
      if (isDone()) {
        stopAll();
        return;
      }
      void fetchStatus().then(snap => {
        if (!snap) return;
        lastSnap = snap;
        if (snap.phase === "ready") {
          control.setLine("dev", "Dev server is back online — reloading…", "info");
          control.setNote("");
          reloadNow();
        } else {
          renderWaiting(snap, " This page will reload automatically once it finishes.");
          watchUntilReady(() => {
            control.setLine("dev", "Dev server ready — reloading…", "info");
            control.setNote("");
            reloadNow();
          }, " This page will reload automatically once it finishes.");
        }
      });
    }, 1000);
  };

  control.onModuleError((script: HTMLScriptElement) => {
    if (isDone()) return true;
    if (recovering) return true;
    recovering = true;
    const src = script.getAttribute("src") || script.src || "";
    const displayPath = scriptDisplayPath(src, view.location?.href ?? "http://localhost/");
    control.setLine("dev", "Checking dev server status…", "info");
    control.setProgress(Math.max(visualProgress, 0.2), true);

    void (async () => {
      const snap = await fetchStatus();
      if (isDone()) return;
      if (!snap) {
        waitForRestartAndReload();
        return;
      }
      lastSnap = snap;
      if (snap.phase !== "ready") {
        renderWaiting(snap, " This page will reload automatically once it finishes.");
        watchUntilReady(() => {
          if (claimReloadBudget(view)) {
            control.setLine("dev", "Dev server ready — reloading…", "info");
            control.setNote("");
            reloadNow();
          } else {
            stopAll();
            control.boot.fail("The dev server finished optimizing, but the app could not start after retrying. Reload the page to try again.");
          }
        }, " This page will reload automatically once it finishes.");
        return;
      }

      let probeFailed = false;
      if (src) {
        try {
          const probe = await view.fetch(src, { cache: "no-store" });
          if (isDone()) return;
          if (probe.status === 504) {
            if (claimReloadBudget(view)) {
              control.setLine("dev", "Dev server updated its dependency cache (HTTP 504) — reloading…", "info");
              control.setNote("");
              reloadNow();
            } else {
              stopAll();
              control.boot.fail("The dev server repeatedly returned HTTP 504 (Outdated Optimize Dep). Reload the page or restart the dev server with --force.");
            }
            return;
          }
          if (!probe.ok) {
            const detail = snap.error ? `: ${snap.error}` : "";
            stopAll();
            control.boot.fail(`Could not load ${displayPath} (HTTP ${probe.status}${probe.statusText ? ` ${probe.statusText}` : ""})${detail}.`);
            return;
          }
        } catch {
          // A browser can block just this URL while the server stays online.
          // Recheck the server below before treating it as a restart.
          probeFailed = true;
        }
      }

      if (snap.error) {
        stopAll();
        control.boot.fail(`Dev server error: ${snap.error}`);
        return;
      }

      // A transitive import may have hit a brief 504 right as Vite finished an optimization pass.
      await new Promise<void>(resolve => { view.setTimeout(resolve, 150); });
      if (isDone()) return;
      const recheck = await fetchStatus();
      if (isDone()) return;
      if (!recheck) {
        waitForRestartAndReload();
        return;
      }
      if (recheck.phase !== "ready") {
        renderWaiting(recheck, " This page will reload automatically once it finishes.");
        watchUntilReady(() => {
          if (claimReloadBudget(view)) {
            control.setLine("dev", "Dev server ready — reloading…", "info");
            control.setNote("");
            reloadNow();
          } else {
            stopAll();
            control.boot.fail("The dev server finished optimizing, but the app could not start after retrying. Reload the page to try again.");
          }
        }, " This page will reload automatically once it finishes.");
        return;
      }
      if (recheck.error) {
        stopAll();
        control.boot.fail(`Dev server error: ${recheck.error}`);
        return;
      }
      if (claimReloadBudget(view, 1)) {
        control.setLine("dev", "A module failed while the dev server was starting — reloading…", "info");
        control.setNote("");
        view.setTimeout(reloadNow, 250);
        return;
      }
      stopAll();
      const failed = probeFailed ? displayPath : `A module imported by ${displayPath}`;
      control.boot.fail(`${failed} failed to load. Check the dev server terminal or browser console, then reload.`);
    })();
    return true;
  });

  if (config.waiting) {
    renderWaiting(lastSnap, " The app will start automatically once it finishes.");
    watchUntilReady(launchDeferredModules, " The app will start automatically once it finishes.");
  } else {
    trackDevModules(0.08);
  }
}
