/**
 * Sizes of the production build's client chunks, raw and gzipped.
 *
 *   bun run bench:build && bun run bench:bundle --label <name>
 * */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "bun";
import { kb, labelArg, printResults, type Results, saveResults } from "./lib";

const dirArg = process.argv.indexOf("--dir");
/** the build's client assets, `--dir <.output>` for another build */
const ASSETS = join(
  dirArg === -1
    ? join(import.meta.dir, "../.output")
    : process.argv[dirArg + 1],
  "public/assets",
);
const label = labelArg("latest");

const chunks = readdirSync(ASSETS)
  .filter((file) => /\.(js|css)$/.test(file))
  .map((file) => {
    const content = readFileSync(join(ASSETS, file));
    return {
      // without the content hash, to compare builds
      name: file.replace(/-[\w-]{8}\.(js|css)$/, ".$1"),
      raw: content.byteLength,
      gzip: gzipSync(content).byteLength,
    };
  })
  .sort((a, b) => b.raw - a.raw);

const results: Results = {
  totals: {
    "all JS (raw)": kb(
      chunks
        .filter((c) => c.name.endsWith(".js"))
        .reduce((s, c) => s + c.raw, 0),
    ),
    "all JS (gzip)": kb(
      chunks
        .filter((c) => c.name.endsWith(".js"))
        .reduce((s, c) => s + c.gzip, 0),
    ),
    "all CSS (gzip)": kb(
      chunks
        .filter((c) => c.name.endsWith(".css"))
        .reduce((s, c) => s + c.gzip, 0),
    ),
  },
};

const seen = new Map<string, number>();
for (const chunk of chunks.filter((c) => c.raw > 4 * 1024)) {
  const n = (seen.get(chunk.name) ?? 0) + 1;
  seen.set(chunk.name, n);
  results[`chunk ${n > 1 ? `${chunk.name} #${n}` : chunk.name}`] = {
    raw: kb(chunk.raw),
    gzip: kb(chunk.gzip),
  };
}

printResults(results);
console.log(`\nsaved ${saveResults("bundle", label, results)}`);
