/**
 * Downloads the sections of the latest official upload of the Convex
 * deployment in .env.local (`npx convex dev`'s) to bench/fixtures.
 *
 *   bun run bench:fixture
 * */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { $ } from "bun";
import { FIXTURE_PATH, UPLOAD_PATH } from "./lib";

const upload =
  await $`npx convex run uploads/queries:getLatestOfficialUploadData {}`.json();
if (!upload?.storageUrl) {
  console.error("The deployment has no official upload");
  process.exit(1);
}
if (!upload.storageId) {
  console.error(
    "The deployment doesn't return the storageId yet, push the functions first",
  );
  process.exit(1);
}

const res = await fetch(upload.storageUrl);
if (!res.ok) throw new Error(`Failed to fetch sections (${res.status})`);

mkdirSync(dirname(FIXTURE_PATH), { recursive: true });
await Bun.write(FIXTURE_PATH, await res.text());
await Bun.write(UPLOAD_PATH, JSON.stringify(upload, null, 2));
console.log(
  `saved ${upload.displayName} (${upload.semester}) to ${FIXTURE_PATH}`,
);
