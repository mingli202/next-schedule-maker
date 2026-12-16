# Performance benchmarks

Measure before and after a change. Results go to `bench/results/<kind>.<label>.json`
(gitignored), compare two labels with `bench:compare`.

```sh
bun run bench:fixture                      # once: real sections from the Convex dev deployment
bun run bench:compute --label before       # CPU work on real data, no build needed
bun run bench:build                        # production build, analytics off
bun run bench:bundle --label before        # chunk sizes of that build
bun run bench:browser --label before       # real browser scenarios against that build
bun run bench:compiler                     # components the React Compiler skips (should be none)

# ...make the change, then the same with --label after, then:
bun run bench:compare browser before after
```

## What each measures

- **compute** (`compute.ts`): the worker's real message handler on the fixture
  (search as typed, autobuild generation), how long the main thread takes to
  receive what it posts back, the payload size, and loading the section store.
- **bundle** (`bundle.ts`): raw and gzip size of every client chunk over 4 KB.
- **browser** (`browser.ts`): Playwright + Chromium against `node .output/server`.
  Each scenario runs in a fresh context, `--runs` times (median), `--cpu 4`
  emulates a slower device, `--only <text>` filters scenarios.
  - React commits and components rendered, counted by a minimal React DevTools
    hook injected before the app loads, no app code involved
  - script time, main thread busy time, layouts, style recalcs: Chrome's own
    counters (CDP `Performance.getMetrics`)
  - long tasks (> 50 ms), slowest input event (Event Timing API), rAF callbacks,
    history entries pushed, JS downloaded, LCP, TTFB, HTML size
- **compiler** (`compiler.ts`): runs `babel-plugin-react-compiler` on `src/` and
  lists the functions it skips. A skipped component gets no automatic
  memoization, so it and its subtree re-render on every render.

Playwright needs Chromium once: `bunx playwright-core install chromium-headless-shell`.
