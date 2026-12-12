/**
 * The semester of the latest official upload
 */
export type CurrentSemester = {
  semester: string;
  /**
   * creation time of the first official upload of this semester, i.e. when
   * it became the semester everyone uses
   */
  since: number;
};

/**
 * When schedules started storing their semester (2026-12-12 09:53:55 EST).
 * Schedules saved before then are all for older semesters
 */
export const SEMESTER_STORED_SINCE = Date.UTC(2026, 11, 12, 14, 53, 55);

/**
 * The semester a saved schedule was made for.
 *
 * Schedules without a semester saved before {@link SEMESTER_STORED_SINCE}
 * are for an older (unknown) semester. Ones saved after it come from clients
 * loaded before the change, and are assumed to be for the official semester
 * at the time they were saved: the current one if saved after it started, an
 * older one otherwise.
 *
 * @returns undefined when the semester is unknown
 */
export function semesterOfSchedule(
  schedule: { semester?: string; creationTime: number },
  current: CurrentSemester | null,
): string | undefined {
  if (schedule.semester !== undefined) {
    return schedule.semester;
  }
  if (
    current &&
    schedule.creationTime >= SEMESTER_STORED_SINCE &&
    schedule.creationTime >= current.since
  ) {
    return current.semester;
  }
  return undefined;
}
