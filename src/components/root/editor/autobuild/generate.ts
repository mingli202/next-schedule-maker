import { getNextAvailableColorIndex } from "src/lib/colors";
import { Iter } from "src/lib/iter";
import {
  filterByCode,
  filterByDaysOff,
  filterByMaxRating,
  filterByMaxScore,
  filterByMinRating,
  filterByMinScore,
  filterByProfessors,
  filterByTimeEnd,
  filterByTimeStart,
} from "src/lib/schedule/filterDown";
import isValidAdditionToSchedule from "src/lib/schedule/isValidAdditionToSchedule";
import type { SectionStore } from "src/types";
import type { Code, GeneratedSchedules } from "src/types/autobuild";
import type { Section } from "src/types/generated";
import type { SavedSection } from "src/types/schedule";

/**
 * The sections of the given course that satisfy its and the global
 * constraints, in the section store's order
 * */
function candidatesOf(
  code: Code,
  sections: Section[],
  dayOff: string[],
  time: [string, string],
) {
  let candidates = filterByCode(Iter.from(sections), code.code);

  candidates = filterByDaysOff(candidates, dayOff.join(""));
  candidates = filterByTimeStart(candidates, time[0]);
  candidates = filterByTimeEnd(candidates, time[1]);

  if (code.professors) {
    candidates = filterByProfessors(candidates, code.professors);
  }

  if (code.ratingRange) {
    if (code.ratingRange.to) {
      candidates = filterByMaxRating(candidates, code.ratingRange.to);
    }
    if (code.ratingRange.from) {
      candidates = filterByMinRating(candidates, code.ratingRange.from);
    }
  }

  if (code.scoreRange) {
    if (code.scoreRange.to) {
      candidates = filterByMaxScore(candidates, code.scoreRange.to);
    }
    if (code.scoreRange.from) {
      candidates = filterByMinScore(candidates, code.scoreRange.from);
    }
  }

  return candidates.collect();
}

/**
 * Every schedule with one section of each course that has no conflict, ordered
 * by the courses' sections order: the first course's first section first.
 *
 * Whether two sections conflict only depends on the pair, so it is computed
 * once per pair instead of once per partial schedule, then the schedules are
 * enumerated depth first.
 * */
export default function generate(
  codes: Code[],
  currentSections: SavedSection[],
  useCurrent: boolean,
  dayOff: string[],
  time: [string, string],
  sectionsById: SectionStore["sectionsById"],
): GeneratedSchedules {
  const base = useCurrent ? currentSections : [];
  const width = codes.length;

  // the color of each position only depends on the colors before it
  const colors: number[] = [];
  const prefix = [...base];
  for (let i = 0; i < width; i++) {
    const colorIndex = getNextAvailableColorIndex(prefix);
    colors.push(colorIndex);
    prefix.push({ sectionId: "", colorIndex });
  }

  const empty = (count: number): GeneratedSchedules => ({
    count,
    base,
    colors,
    sectionIds: [],
    sections: new Uint16Array(0),
  });

  // a schedule needs at least one section
  if (width === 0) {
    return empty(base.length > 0 ? 1 : 0);
  }

  const sections = Iter.from(sectionsById.values())
    .filter((section) => codes.some((c) => c.code === section.code))
    .collect();
  const baseSections = base
    .map((s) => sectionsById.get(s.sectionId))
    .filter((s) => s !== undefined);

  // every candidate of every position gets a slot, the same section can be a
  // candidate of two positions when their codes overlap
  const slots: Section[] = [];
  /** the slots of each position, [start, end) */
  const ranges: [number, number][] = [];
  for (const code of codes) {
    const start = slots.length;
    for (const section of candidatesOf(code, sections, dayOff, time)) {
      if (isValidAdditionToSchedule(section, baseSections)) {
        slots.push(section);
      }
    }
    ranges.push([start, slots.length]);
  }

  if (ranges.some(([start, end]) => start === end)) {
    return empty(0);
  }

  const slotCount = slots.length;
  /** compatible[a * slotCount + b]: slots a and b can be in one schedule */
  const compatible = new Uint8Array(slotCount * slotCount);
  for (let a = 0; a < slotCount; a++) {
    for (let b = a + 1; b < slotCount; b++) {
      const ok = isValidAdditionToSchedule(slots[a], [slots[b]]) ? 1 : 0;
      compatible[a * slotCount + b] = ok;
      compatible[b * slotCount + a] = ok;
    }
  }

  const Indices = slotCount > 0xffff ? Uint32Array : Uint16Array;
  let out: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer> = new Indices(
    width * 1024,
  );
  let count = 0;

  /** the slot picked at each position */
  const picked = new Int32Array(width);
  /** the next slot to try at each position */
  const next = new Int32Array(width);
  next[0] = ranges[0][0];
  let depth = 0;

  while (depth >= 0) {
    const end = ranges[depth][1];
    let slot = next[depth];

    // the next slot that fits with the ones picked before it
    for (; slot < end; slot++) {
      const row = slot * slotCount;
      let fits = true;
      for (let j = 0; j < depth; j++) {
        if (compatible[row + picked[j]] === 0) {
          fits = false;
          break;
        }
      }
      if (fits) {
        break;
      }
    }

    if (slot === end) {
      depth--;
      continue;
    }

    picked[depth] = slot;
    next[depth] = slot + 1;

    if (depth < width - 1) {
      depth++;
      next[depth] = ranges[depth][0];
      continue;
    }

    if ((count + 1) * width > out.length) {
      const grown = new Indices(out.length * 2);
      grown.set(out);
      out = grown;
    }
    out.set(picked, count * width);
    count++;
  }

  return {
    count,
    base,
    colors,
    sectionIds: slots.map((section) => section.id),
    // exactly sized, it is transferred to the main thread
    sections: out.slice(0, count * width),
  };
}
