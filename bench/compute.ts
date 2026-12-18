/**
 * CPU benchmarks of the app's data work, on real sections (bench/fixtures).
 * Runs the worker's real message handler, and measures the structured clone of
 * what it posts back, which the main thread pays to receive.
 *
 *   bun run bench:compute --label <name>
 * */
import { serialize } from "bun:jsc";
import { existsSync } from "node:fs";
import { sectionStoreQueryOptions } from "src/lib/store/section";
import { officialToSource } from "src/lib/store/data-source";
import { SectionByIdSchema, type SectionStore } from "src/types";
import type { Section } from "src/types/generated";
import type { WorkerMessage, WorkerResponse } from "src/types/worker";
import { messageHandler } from "src/workers/handler";
import {
  count,
  FIXTURE_PATH,
  kb,
  UPLOAD_PATH,
  labelArg,
  mb,
  ms,
  printResults,
  type Results,
  saveResults,
  time,
} from "./lib";

if (!existsSync(FIXTURE_PATH) || !existsSync(UPLOAD_PATH)) {
  console.error("Missing fixture, run `bun run bench:fixture` first");
  process.exit(1);
}
const upload = await Bun.file(UPLOAD_PATH).json();
if (!upload.storageId) {
  console.error("Outdated fixture, run `bun run bench:fixture` again");
  process.exit(1);
}

const label = labelArg("latest");
const results: Results = {};
const text = await Bun.file(FIXTURE_PATH).text();

// --- loading the section store -------------------------------------------
{
  const parsed = time(() => JSON.parse(text));
  const zod = time(() => SectionByIdSchema.parse(parsed.result));
  const raw = {
    semester: "bench",
    filename: "bench",
    sectionsById: zod.result,
  };
  const { select } = sectionStoreQueryOptions(officialToSource(upload));
  if (!select) throw new Error("the section store query has no select");

  // every useSectionStore() caller runs the query's select with the same data.
  // New data each run, as a fetch gives: select may cache its result per data,
  // the warmup runs would leave only cache hits to measure
  const callers = 50;
  const selects = time(() => {
    const fetched = { ...raw };
    for (let i = 0; i < callers; i++) select(fetched);
  });

  const store = select(raw) as SectionStore;
  const clone = time(() => structuredClone(store));

  results["store load"] = {
    "JSON.parse": ms(parsed.ms),
    "zod parse": ms(zod.ms),
    [`select × ${callers} callers`]: ms(selects.ms),
    "worker init clone": ms(clone.ms),
    "worker init payload": kb(serialize(store).byteLength),
  };

  messageHandler({ type: "init", sectionStore: store });
}

const sections: Record<string, Section> = JSON.parse(text);
const firstSectionOf = (code: string) => {
  const section = Object.values(sections).find((s) => s.code === code);
  if (!section) throw new Error(`no section for ${code} in the fixture`);
  return section;
};

/** Runs a message through the worker handler and receives its response */
function roundTrip(message: WorkerMessage, runs = 5) {
  const handled = time(() => messageHandler(message), { runs, warmup: 1 });
  const response = handled.result as WorkerResponse;
  // the worker transfers the generated schedules' buffer: moving it is free,
  // the rest of the response is copied
  const copied =
    response.type === "generate" && "sections" in response.schedules
      ? {
          ...response,
          schedules: { ...response.schedules, sections: new Uint16Array(0) },
        }
      : response;
  const received = time(() => structuredClone(copied), {
    runs,
    warmup: 1,
  });
  return {
    response,
    handleMs: handled.ms,
    receiveMs: received.ms,
    bytes: serialize(response).byteLength,
  };
}

// --- search, as typed with live search ------------------------------------
{
  const typed = "calculus";
  let handle = 0;
  let receive = 0;
  let bytes = 0;
  for (let i = 1; i <= typed.length; i++) {
    const r = roundTrip({
      type: "search",
      requestId: i,
      search: { q: typed.slice(0, i), sections: undefined },
    });
    handle += r.handleMs;
    receive += r.receiveMs;
    bytes += r.bytes;
  }
  results[`search: typing "${typed}"`] = {
    "worker time": ms(handle),
    "main thread receive": ms(receive),
    "payload posted": kb(bytes),
  };

  for (const q of ["c", "MW", "10:00-16:00"]) {
    const r = roundTrip({
      type: "search",
      requestId: 0,
      search: { q, sections: undefined },
    });
    results[`search: "${q}"`] = {
      "worker time": ms(r.handleMs),
      "main thread receive": ms(r.receiveMs),
      "payload posted": kb(r.bytes),
    };
  }
}

// --- autobuild generation ---------------------------------------------------
{
  const SCI5 = [
    "201-SN3-RE",
    "202-SN2-RE",
    "203-SN3-RE",
    "101-SN1-RE",
    "603-102-MQ",
  ];
  const SCI7 = [...SCI5, "345-102-MQ", "109-102-MQ"];
  const scenarios: {
    name: string;
    codes: string[];
    dayOff?: string[];
    time?: [string, string];
    current?: string[];
  }[] = [
    { name: "5 courses", codes: SCI5 },
    {
      name: "5 courses, F off, 08:00-16:00",
      codes: SCI5,
      dayOff: ["F"],
      time: ["08:00", "16:00"],
    },
    {
      name: "5 courses + 2 current",
      codes: SCI5,
      current: ["109-102-MQ", "345-102-MQ"],
    },
    { name: "7 courses, F off", codes: SCI7, dayOff: ["F"] },
    { name: "7 courses", codes: SCI7 },
  ];

  for (const s of scenarios) {
    const currentSections = (s.current ?? []).map((code, colorIndex) => ({
      sectionId: firstSectionOf(code).id,
      colorIndex,
    }));
    const runs = s.name === "7 courses" ? 1 : 3;
    const r = roundTrip(
      {
        type: "generate",
        codes: s.codes.map((code) => ({ code })),
        currentSections,
        useCurrent: currentSections.length > 0,
        dayOff: s.dayOff ?? [],
        time: s.time ?? ["00:00", "23:59"],
      },
      runs,
    );
    const response = r.response as Extract<
      WorkerResponse,
      { type: "generate" }
    >;
    results[`autobuild: ${s.name}`] = {
      "schedules (count)": count(resultCount(response)),
      "worker time": ms(r.handleMs),
      "main thread receive": ms(r.receiveMs),
      "payload posted": mb(r.bytes),
    };
  }
}

/** how many schedules a generate response holds */
function resultCount(response: Extract<WorkerResponse, { type: "generate" }>) {
  return response.schedules.count;
}

printResults(results);
console.log(`\nsaved ${saveResults("compute", label, results)}`);
