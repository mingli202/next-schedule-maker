/**
 * Lists the components and hooks the React Compiler skips: they then get no
 * automatic memoization, and every render re-renders their whole subtree.
 *
 *   bun run bench:compiler
 * */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
// @ts-expect-error: no types
import { transformSync } from "@babel/core";
import { reactCompilerPreset } from "@vitejs/plugin-react";

const ROOT = join(import.meta.dir, "..");

/** skips that can't be fixed, by file and reason */
const ALLOWED = [
  {
    // ConvexProviderWithAuth takes the auth hook as a prop, the component
    // only renders its children
    file: "src/integrations/ConvexClientProvider.tsx",
    reason: "Hooks may not be referenced as normal values",
  },
];
const SRC = join(ROOT, "src");

const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f) && !/\.(spec|test)\.tsx?$/.test(f))
  .filter((f) => !f.endsWith("routeTree.gen.ts"))
  .map((f) => join(SRC, f));

let skipped = 0;
for (const file of files) {
  transformSync(readFileSync(file, "utf8"), {
    filename: file,
    babelrc: false,
    configFile: false,
    presets: [
      ["@babel/preset-typescript", { isTSX: true, allExtensions: true }],
      // the build's preset (vite.config.ts) with the same options, plus the
      // logger
      reactCompilerPreset({
        panicThreshold: "none",
        logger: {
          logEvent(_: string | null, event: Record<string, any>) {
            if (event.kind !== "CompileError") return;
            const detail = event.detail?.options ?? event.detail ?? {};
            const line = detail.loc?.start?.line ?? event.fnLoc?.start?.line;
            const allowed = ALLOWED.some(
              (a) =>
                relative(ROOT, file) === a.file &&
                String(detail.reason).startsWith(a.reason),
            );
            if (allowed) return;
            console.log(
              `${relative(ROOT, file)}:${line ?? "?"}  ${detail.reason ?? "unknown reason"}`,
            );
            skipped++;
          },
        },
      }).preset,
    ],
  });
}

console.log(
  skipped === 0
    ? `the React Compiler compiles all ${files.length} files`
    : `\n${skipped} function(s) skipped by the React Compiler`,
);
process.exit(skipped === 0 ? 0 : 1);
