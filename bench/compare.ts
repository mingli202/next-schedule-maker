/**
 * Compares two result files of the same kind.
 *
 *   bun run bench:compare <kind> <before label> <after label>
 *   e.g. bun run bench:compare browser baseline optimized
 * */
import { join } from "node:path";
import { loadResults, RESULTS_DIR } from "./lib";

const [kind, beforeLabel, afterLabel] = process.argv.slice(2);
if (!kind || !beforeLabel || !afterLabel) {
  console.error("usage: bun run bench:compare <kind> <before> <after>");
  process.exit(1);
}

const before = loadResults(join(RESULTS_DIR, `${kind}.${beforeLabel}.json`));
const after = loadResults(join(RESULTS_DIR, `${kind}.${afterLabel}.json`));

const fmt = (v: number | undefined, unit: string) =>
  v === undefined ? "—" : `${v}${unit ? ` ${unit}` : ""}`;

for (const scenario of new Set([
  ...Object.keys(before),
  ...Object.keys(after),
])) {
  console.log(`\n${scenario}`);
  const metrics = new Set([
    ...Object.keys(before[scenario] ?? {}),
    ...Object.keys(after[scenario] ?? {}),
  ]);
  for (const metric of metrics) {
    const b = before[scenario]?.[metric];
    const a = after[scenario]?.[metric];
    const unit = (a ?? b)?.unit ?? "";
    let change = "";
    if (a && b && b.value !== 0) {
      const pct = ((a.value - b.value) / b.value) * 100;
      change = `${pct > 0 ? "+" : ""}${pct.toFixed(0)}%`;
    } else if (a && b) {
      change = a.value === 0 ? "=" : "new";
    }
    console.log(
      `  ${metric.padEnd(30)} ${fmt(b?.value, unit).padStart(14)} → ${fmt(a?.value, unit).padStart(14)}  ${change}`,
    );
  }
}
