/**
 * Real-browser benchmarks of the production build, with Playwright and
 * Chromium. Each scenario runs in a fresh browser context (empty storage).
 *
 *   bun run bench:build                # production build, analytics off
 *   bun run bench:browser --label <name> [--runs 3] [--cpu 4] [--only search]
 *
 * Metrics, all measured over the scenario only:
 * - React commits and components rendered: from a minimal React DevTools hook
 *   injected before the app loads, a component counts as rendered when React
 *   did work for it in the commit (mounts included)
 * - script/task/layout time, layout and style recalc counts, JS heap: Chrome's
 *   own counters (CDP Performance.getMetrics)
 * - long tasks: total time of main thread tasks over 50 ms
 * - interaction: the slowest input event duration (Event Timing API)
 * - rAF callbacks, history entries pushed, bytes downloaded
 * */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type BrowserContext,
  type CDPSession,
  chromium,
  type Page,
} from "playwright-core";
import isValidAdditionToSchedule from "src/lib/schedule/isValidAdditionToSchedule";
import type { Section } from "src/types/generated";
import {
  count,
  FIXTURE_PATH,
  kb,
  labelArg,
  type Metric,
  median,
  mb,
  ms,
  printResults,
  type Results,
  saveResults,
  UPLOAD_PATH,
} from "./lib";

const ROOT = join(import.meta.dir, "..");
const PORT = 4319;
const BASE = `http://localhost:${PORT}`;

const argValue = (name: string) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};
const label = labelArg("latest");
const RUNS = Number(argValue("--runs") ?? 3);
const CPU = Number(argValue("--cpu") ?? 1);
const ONLY = argValue("--only");
/** `--build <.output dir>` to run against another build, e.g. a saved one */
const SERVER_ENTRY = join(
  argValue("--build") ?? join(ROOT, ".output"),
  "server/index.mjs",
);

if (!existsSync(SERVER_ENTRY)) {
  console.error("Missing production build, run `bun run bench:build` first");
  process.exit(1);
}

// --- in-page instrumentation, runs before any app script ------------------
function instrument() {
  const perf = {
    commits: 0,
    rendered: 0,
    raf: 0,
    longTaskMs: 0,
    maxEventMs: 0,
    lcp: 0,
    byName: {} as Record<string, number>,
  };
  (window as unknown as { __PERF__: typeof perf }).__PERF__ = perf;

  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) =>
    raf((t) => {
      perf.raf++;
      cb(t);
    });

  // function, class, forwardRef, memo and simple memo components
  const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
  const PERFORMED_WORK = 1;
  type Fiber = {
    tag: number;
    flags: number;
    type: { displayName?: string; name?: string; type?: unknown } | null;
    child: Fiber | null;
    sibling: Fiber | null;
    alternate: Fiber | null;
  };
  const nameOf = (fiber: Fiber) => {
    let type = fiber.type as Record<string, unknown> | null;
    if (type && (fiber.tag === 14 || fiber.tag === 11)) {
      type = (type.type ?? type.render ?? type) as Record<string, unknown>;
    }
    return (
      (type?.displayName as string) || (type?.name as string) || "Anonymous"
    );
  };
  // like React DevTools: a subtree whose child list was not re-created was not
  // rendered in this commit, its fibers still carry flags of older renders
  const countRendered = (root: Fiber) => {
    const stack = [root];
    while (stack.length) {
      const fiber = stack.pop() as Fiber;
      const mounted = fiber.alternate === null;
      if (
        COMPONENT_TAGS.has(fiber.tag) &&
        (mounted || fiber.flags & PERFORMED_WORK)
      ) {
        perf.rendered++;
        const name = nameOf(fiber);
        perf.byName[name] = (perf.byName[name] ?? 0) + 1;
      }
      if (fiber.child && (mounted || fiber.child !== fiber.alternate?.child)) {
        for (let c: Fiber | null = fiber.child; c; c = c.sibling) {
          stack.push(c);
        }
      }
    }
  };

  const renderers = new Map();
  (
    window as unknown as Record<string, unknown>
  ).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers,
    supportsFiber: true,
    isDisabled: false,
    inject(renderer: unknown) {
      renderers.set(renderers.size + 1, renderer);
      return renderers.size;
    },
    checkDCE() {},
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id: number, root: { current: Fiber }) {
      perf.commits++;
      countRendered(root.current);
    },
  };

  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      perf.longTaskMs += entry.duration;
    }
  }).observe({ type: "longtask", buffered: true });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      perf.maxEventMs = Math.max(perf.maxEventMs, entry.duration);
    }
  }).observe({
    type: "event",
    durationThreshold: 16,
    buffered: true,
  } as PerformanceObserverInit);
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      perf.lcp = entry.startTime;
    }
  }).observe({ type: "largest-contentful-paint", buffered: true });
}

type Snapshot = {
  commits: number;
  rendered: number;
  raf: number;
  longTaskMs: number;
  maxEventMs: number;
  lcp: number;
  byName: Record<string, number>;
  history: number;
  jsBytes: number;
  time: number;
  cdp: Record<string, number>;
};

/**
 * The counters so far. maxEventMs is a maximum, not a total: it is reset, so
 * the next snapshot's is the slowest event since this one
 * */
async function snapshot(page: Page, cdp: CDPSession): Promise<Snapshot> {
  const inPage = await page.evaluate(() => {
    const perf = (window as unknown as { __PERF__: Snapshot }).__PERF__;
    const maxEventMs = perf.maxEventMs;
    perf.maxEventMs = 0;
    const jsBytes = performance
      .getEntriesByType("resource")
      .filter((e) => (e as PerformanceResourceTiming).name.endsWith(".js"))
      .reduce(
        (sum, e) => sum + (e as PerformanceResourceTiming).encodedBodySize,
        0,
      );
    return {
      ...perf,
      maxEventMs,
      byName: { ...perf.byName },
      history: history.length,
      jsBytes,
      time: performance.now(),
    };
  });
  const { metrics } = await cdp.send("Performance.getMetrics");
  return {
    ...inPage,
    cdp: Object.fromEntries(metrics.map((m) => [m.name, m.value])),
  };
}

/** what happened between two snapshots */
function delta(before: Snapshot, after: Snapshot): Record<string, Metric> {
  const d = (key: string) => after.cdp[key] - before.cdp[key];
  return {
    "React commits": count(after.commits - before.commits),
    "components rendered": count(after.rendered - before.rendered),
    "script time": ms(d("ScriptDuration") * 1000),
    "main thread busy": ms(d("TaskDuration") * 1000),
    "long tasks": ms(after.longTaskMs - before.longTaskMs),
    layouts: count(d("LayoutCount")),
    "style recalcs": count(d("RecalcStyleCount")),
    "layout time": ms(d("LayoutDuration") * 1000),
  };
}

function topRendered(before: Snapshot, after: Snapshot, n = 6) {
  return Object.entries(after.byName)
    .map(([name, c]) => [name, c - (before.byName[name] ?? 0)] as const)
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([name, c]) => `${name}×${c}`)
    .join(", ");
}

const notes: Record<string, string> = {};

async function newPage(context: BrowserContext) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  if (CPU > 1) {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
  }
  return { page, cdp };
}

/** waits until the main thread had no long task for `quietMs` */
async function settle(page: Page, quietMs = 500) {
  await page.evaluate(
    (quiet) =>
      new Promise<void>((resolve) => {
        let last = performance.now();
        new PerformanceObserver(() => {
          last = performance.now();
        }).observe({ type: "longtask" });
        const check = () =>
          performance.now() - last >= quiet ? resolve() : setTimeout(check, 50);
        setTimeout(check, quiet);
      }),
    quietMs,
  );
}

async function loadMetrics(page: Page, cdp: CDPSession, path: string) {
  const empty = {
    commits: 0,
    rendered: 0,
    raf: 0,
    longTaskMs: 0,
    maxEventMs: 0,
    lcp: 0,
    byName: {},
    history: 0,
    jsBytes: 0,
    time: 0,
    cdp: { ScriptDuration: 0, TaskDuration: 0, LayoutCount: 0 },
  } as unknown as Snapshot;
  await page.goto(BASE + path, { waitUntil: "load" });
  await settle(page);
  const after = await snapshot(page, cdp);
  const nav = await page.evaluate(() => {
    const n = performance.getEntriesByType(
      "navigation",
    )[0] as PerformanceNavigationTiming;
    return {
      ttfb: n.responseStart,
      dcl: n.domContentLoadedEventEnd,
      html: n.decodedBodySize,
    };
  });
  const d = delta(empty, after);
  return {
    "server response (TTFB)": ms(nav.ttfb),
    "DOM content loaded": ms(nav.dcl),
    LCP: ms(after.lcp),
    "HTML size": kb(nav.html),
    "JS downloaded": kb(after.jsBytes),
    "React commits": d["React commits"],
    "components rendered": d["components rendered"],
    "script time": d["script time"],
    "main thread busy": d["main thread busy"],
    "long tasks": d["long tasks"],
    "JS heap": mb(after.cdp.JSHeapUsedSize),
  };
}

// --- scenarios ---------------------------------------------------------------
type Scenario = (context: BrowserContext) => Promise<Record<string, Metric>>;

const { officialUploadId } = JSON.parse(readFileSync(UPLOAD_PATH, "utf8"));
const fixture: Record<string, Section> = JSON.parse(
  readFileSync(FIXTURE_PATH, "utf8"),
);

const SCI5 = [
  "201-SN3-RE",
  "202-SN2-RE",
  "203-SN3-RE",
  "101-SN1-RE",
  "603-102-MQ",
];
const SCI7 = [...SCI5, "345-102-MQ", "109-102-MQ"];

/** a schedule of 5 non conflicting sections */
const SCHEDULE = SCI5.reduce<Section[]>((schedule, code) => {
  const section = Object.values(fixture).find(
    (s) => s.code === code && isValidAdditionToSchedule(s, schedule),
  );
  if (!section) throw new Error(`no section of ${code} fits the schedule`);
  return [...schedule, section];
}, []).map((section, colorIndex) => ({ sectionId: section.id, colorIndex }));

const search = (params: Record<string, unknown>) =>
  `?${Object.entries(params)
    .map(
      ([k, v]) =>
        `${k}=${encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v))}`,
    )
    .join("&")}`;

const autobuild =
  (codes: string[], timeoutMs: number): Scenario =>
  async (context) => {
    await context.addInitScript(
      (options) => {
        if (!sessionStorage.getItem("bench-seeded")) {
          sessionStorage.setItem("bench-seeded", "1");
          sessionStorage.setItem("autobuilder-options", options);
        }
      },
      JSON.stringify({
        codes: codes.map((code) => ({ code })),
        useCurrent: false,
        dayOff: [],
        time: ["00:00", "23:59"],
      }),
    );
    const { page, cdp } = await newPage(context);
    await page.goto(`${BASE}/editor/autobuild`, { waitUntil: "load" });
    const button = page.getByRole("button", { name: "Generate" });
    await button.waitFor();
    await settle(page);

    const before = await snapshot(page, cdp);
    const start = Date.now();
    await button.click();
    await page.getByText(/schedules generated/).waitFor({ timeout: timeoutMs });
    const generated = Date.now() - start;
    await settle(page);
    const after = await snapshot(page, cdp);

    // leave and come back: the results are restored from the cache
    await page.goto(`${BASE}/editor/search`, { waitUntil: "load" });
    const reopenStart = Date.now();
    await page.goto(`${BASE}/editor/autobuild`, { waitUntil: "load" });
    await page.getByText(/schedules generated/).waitFor({ timeout: timeoutMs });
    const reopened = Date.now() - reopenStart;

    return {
      "click → results shown": ms(generated),
      ...delta(before, after),
      "JS heap after": mb(after.cdp.JSHeapUsedSize),
      "reload → results restored": ms(reopened),
    };
  };

const scenarios: Record<string, Scenario> = {
  "landing: load": async (context) => {
    const { page, cdp } = await newPage(context);
    return loadMetrics(page, cdp, "/");
  },

  "landing: 5 s idle (background animation)": async (context) => {
    const { page, cdp } = await newPage(context);
    await page.goto(`${BASE}/`, { waitUntil: "load" });
    await settle(page);
    // the background schedules start one after another
    await page.waitForTimeout(3000);
    const before = await snapshot(page, cdp);
    await page.waitForTimeout(5000);
    const after = await snapshot(page, cdp);
    notes["landing: 5 s idle (background animation)"] = topRendered(
      before,
      after,
    );
    return {
      "rAF callbacks / s": count(Math.round((after.raf - before.raf) / 5)),
      ...delta(before, after),
    };
  },

  "editor: load with 5 sections": async (context) => {
    const { page, cdp } = await newPage(context);
    return loadMetrics(
      page,
      cdp,
      `/editor/saved${search({ sections: SCHEDULE })}`,
    );
  },

  "login: load": async (context) => {
    const { page, cdp } = await newPage(context);
    return loadMetrics(page, cdp, "/login");
  },

  'search: type "calculus" (live search)': async (context) => {
    const { page, cdp } = await newPage(context);
    await page.goto(`${BASE}/editor/search${search({ activeSearch: true })}`, {
      waitUntil: "load",
    });
    const input = page.locator("#search");
    await input.waitFor();
    await settle(page);
    const before = await snapshot(page, cdp);
    await input.click();
    // slower than the 200 ms live search debounce, each keystroke searches
    await input.pressSequentially("calculus", { delay: 250 });
    await page.waitForTimeout(800);
    await settle(page);
    const after = await snapshot(page, cdp);
    notes['search: type "calculus" (live search)'] = topRendered(before, after);
    return {
      ...delta(before, after),
      "slowest input event": ms(after.maxEventMs),
      "history entries pushed": count(after.history - before.history),
    };
  },

  "search: hover results 10 times (preview on)": async (context) => {
    const { page, cdp } = await newPage(context);
    await page.goto(
      `${BASE}/editor/search${search({ activeSearch: true, previewSectionId: "none", q: "c" })}`,
      { waitUntil: "load" },
    );
    const items = page.locator("[data-index]");
    await items.nth(3).waitFor();
    await settle(page);
    const before = await snapshot(page, cdp);
    // down the first 4 results and back up
    for (const i of [0, 1, 2, 3, 2, 1, 0, 1, 2, 3]) {
      await items.nth(i).hover();
      await page.waitForTimeout(60);
    }
    await page.mouse.move(0, 0);
    await page.waitForTimeout(300);
    await settle(page);
    const after = await snapshot(page, cdp);
    notes["search: hover results 10 times (preview on)"] = topRendered(
      before,
      after,
    );
    return {
      ...delta(before, after),
      "history entries pushed": count(after.history - before.history),
    };
  },

  "search: add then remove a section, twice": async (context) => {
    const { page, cdp } = await newPage(context);
    await page.goto(`${BASE}/editor/search${search({ q: "calc" })}`, {
      waitUntil: "load",
    });
    // the results are all one course: adding one makes the others invalid
    const add = page.locator("[data-index] button:has(.lucide-plus)");
    const remove = page.locator("[data-index] button:has(.lucide-minus)");
    await add.first().waitFor();
    await settle(page);
    const before = await snapshot(page, cdp);
    for (let i = 0; i < 2; i++) {
      // forced: the buttons animate, actionability checks wait for them
      await add.first().click({ force: true });
      await remove.first().waitFor();
      await page.waitForTimeout(250);
      await remove.first().click({ force: true });
      await add.first().waitFor();
      await page.waitForTimeout(250);
    }
    await settle(page);
    const after = await snapshot(page, cdp);
    notes["search: add then remove a section, twice"] = topRendered(
      before,
      after,
    );
    return {
      ...delta(before, after),
      "slowest input event": ms(after.maxEventMs),
    };
  },

  "editor: hover the Settings link": async (context) => {
    const { page, cdp } = await newPage(context);
    await page.goto(`${BASE}/editor/search`, { waitUntil: "load" });
    await settle(page);
    const before = await snapshot(page, cdp);
    await page.locator('a[href^="/editor/settings"]').first().hover();
    await page.waitForTimeout(1500);
    const after = await snapshot(page, cdp);
    return { "JS downloaded": kb(after.jsBytes - before.jsBytes) };
  },

  "autobuild: generate 5 courses": autobuild(SCI5, 60_000),
  "autobuild: generate 7 courses": autobuild(SCI7, 120_000),
};

// --- runner ------------------------------------------------------------------
async function startServer() {
  const server = spawn("node", [SERVER_ENTRY], {
    env: { ...process.env, PORT: String(PORT), NITRO_PORT: String(PORT) },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(BASE)).ok) return server;
    } catch {}
    await Bun.sleep(100);
  }
  server.kill();
  throw new Error("the production server did not start");
}

let server: ChildProcess | undefined;
const browser = await chromium.launch();
try {
  server = await startServer();
  const results: Results = {};

  for (const [name, scenario] of Object.entries(scenarios)) {
    if (ONLY && !name.includes(ONLY)) continue;
    const runs: Record<string, Metric>[] = [];
    for (let run = 0; run < RUNS; run++) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      // never send analytics from benchmarks
      await context.route(/posthog|_vercel\/(insights|speed)/, (route) =>
        route.abort(),
      );
      await context.addInitScript(instrument);
      // the release notes dialog opens on a first visit and covers the page
      await context.addInitScript((version) => {
        localStorage.setItem("last-seen-version", version);
      }, officialUploadId);
      try {
        runs.push(await scenario(context));
      } catch (e) {
        console.error(`${name}: run ${run + 1} failed:`, (e as Error).message);
      } finally {
        await context.close();
      }
    }
    if (runs.length === 0) {
      results[name] = { "failed runs": count(RUNS) };
      continue;
    }
    results[name] = Object.fromEntries(
      Object.entries(runs[0]).map(([metric, { unit }]) => [
        metric,
        { value: median(runs.map((r) => r[metric].value)), unit },
      ]),
    );
    if (runs.length < RUNS) {
      results[name]["failed runs"] = count(RUNS - runs.length);
    }
    console.error(`done: ${name}`);
  }

  printResults(results);
  for (const [name, note] of Object.entries(notes)) {
    console.log(`\nmost rendered in "${name}": ${note}`);
  }
  console.log(
    `\nsaved ${saveResults("browser", CPU > 1 ? `${label}.cpu${CPU}` : label, results)}`,
  );
} finally {
  await browser.close();
  server?.kill();
}
