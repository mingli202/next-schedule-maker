/**
 * An official upload: from `since` on, `semester` is the semester everyone
 * uses (until the next official upload)
 */
export type OfficialSemesterPeriod = {
  semester: string;
  /** creation time of the official upload */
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
 * at the time they were saved.
 *
 * @param history the official uploads since the one that was the latest at
 *                {@link SEMESTER_STORED_SINCE}, oldest first
 * @returns undefined when the semester is unknown
 */
export function semesterOfSchedule(
  schedule: { semester?: string; creationTime: number },
  history: OfficialSemesterPeriod[],
): string | undefined {
  if (schedule.semester !== undefined) {
    return schedule.semester;
  }
  if (schedule.creationTime < SEMESTER_STORED_SINCE) {
    return undefined;
  }

  let semester: string | undefined;
  for (const period of history) {
    if (period.since > schedule.creationTime) {
      break;
    }
    semester = period.semester;
  }
  return semester;
}

/** in the order they happen in a year */
const SEASONS = ["winter", "spring", "summer", "fall"];

/**
 * Orders semesters named like the pdf titles, e.g. "FALL 2026"
 * @returns undefined when either can't be parsed
 */
function compareSemesters(a: string, b: string): number | undefined {
  const parse = (semester: string) => {
    const match = /^\s*(winter|spring|summer|fall)\s*(\d{4})\s*$/i.exec(
      semester,
    );
    return match
      ? Number(match[2]) * SEASONS.length +
          SEASONS.indexOf(match[1].toLowerCase())
      : undefined;
  };
  const [x, y] = [parse(a), parse(b)];
  return x === undefined || y === undefined ? undefined : x - y;
}

/**
 * Whether `semester` is known to come before `than`, false when either can't
 * be parsed
 */
export function isOlderSemester(semester: string, than: string): boolean {
  return (compareSemesters(semester, than) ?? 0) < 0;
}
