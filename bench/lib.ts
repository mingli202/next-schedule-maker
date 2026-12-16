import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A measured value, lower is better unless the name says otherwise */
export type Metric = { value: number; unit: string };
/** scenario → metric → value */
export type Results = Record<string, Record<string, Metric>>;

export const RESULTS_DIR = join(import.meta.dir, "results");
export const FIXTURE_PATH = join(import.meta.dir, "fixtures", "sections.json");
/** the official upload the fixture's sections are from */
export const UPLOAD_PATH = join(import.meta.dir, "fixtures", "upload.json");

export function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Runs fn `runs` times after `warmup` runs and returns the median duration in
 * ms, with the last result
 * */
export function time<T>(fn: () => T, { runs = 7, warmup = 2 } = {}) {
  let result!: T;
  for (let i = 0; i < warmup; i++) {
    result = fn();
  }

  const durations: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    result = fn();
    durations.push(performance.now() - start);
  }

  return { ms: median(durations), result };
}

export const ms = (value: number): Metric => ({
  value: round(value),
  unit: "ms",
});
export const count = (value: number): Metric => ({ value, unit: "" });
export const kb = (bytes: number): Metric => ({
  value: round(bytes / 1024),
  unit: "KB",
});
export const mb = (bytes: number): Metric => ({
  value: round(bytes / 1024 / 1024),
  unit: "MB",
});

function round(value: number) {
  return value >= 100 ? Math.round(value) : Math.round(value * 100) / 100;
}

/** `--label <name>` from the command line, the results file name */
export function labelArg(fallback: string) {
  const i = process.argv.indexOf("--label");
  return i === -1 ? fallback : process.argv[i + 1];
}

export function saveResults(kind: string, label: string, results: Results) {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const path = join(RESULTS_DIR, `${kind}.${label}.json`);
  writeFileSync(path, `${JSON.stringify(results, null, 2)}\n`);
  return path;
}

export function loadResults(path: string): Results {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function printResults(results: Results) {
  for (const [scenario, metrics] of Object.entries(results)) {
    console.log(`\n${scenario}`);
    for (const [name, { value, unit }] of Object.entries(metrics)) {
      console.log(`  ${name.padEnd(34)} ${String(value).padStart(10)} ${unit}`);
    }
  }
}
