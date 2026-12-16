import type { SavedSection } from "./schedule";

export type Code = {
  code: string;
  professors?: string[];
  ratingRange?: { from?: number; to?: number };
  scoreRange?: { from?: number; to?: number };
};

/**
 * Schedules made by autobuild, packed: there can be millions, as objects they
 * take hundreds of MB to post from the worker and store. Every schedule starts
 * with the same base sections, then has one section per course, whose color
 * only depends on its position. Read one with {@link scheduleAt}.
 * */
export type GeneratedSchedules = {
  /** how many schedules */
  count: number;
  /** the sections every schedule starts with, the current ones or none */
  base: SavedSection[];
  /** the color of the section at each position after the base */
  colors: number[];
  /** the sections the schedules pick from */
  sectionIds: string[];
  /**
   * `count × colors.length` indices into sectionIds, row by row: schedule i
   * picks sectionIds[sections[i * colors.length + j]] at position j
   */
  sections: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;
};

/** The schedule at the given index */
export function scheduleAt(
  generated: GeneratedSchedules,
  index: number,
): SavedSection[] {
  const width = generated.colors.length;
  const start = index * width;

  return [
    ...generated.base,
    ...generated.colors.map((colorIndex, j) => ({
      sectionId: generated.sectionIds[generated.sections[start + j]],
      colorIndex,
    })),
  ];
}
