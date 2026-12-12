import type { Rating, Section } from "../types.generated";

/**
 * Whether the prof name is blank, as on leclabs without a prof
 */
export function isBlankProf(prof: string) {
  return prof.trim() === "";
}

/**
 * The given profs without duplicates or blank names
 */
export function uniqueProfs(profs: Iterable<string>): string[] {
  return [...new Set(profs)].filter((prof) => !isBlankProf(prof));
}

/**
 * Every prof teaching one of the given sections, once each
 */
export function profsOf(sectionsById: Record<string, Section>): string[] {
  return uniqueProfs(
    Object.values(sectionsById).flatMap((section) =>
      section.leclabs.map((leclab) => leclab.prof),
    ),
  );
}

/**
 * Copies of the given sections with each leclab's rating set to its prof's
 * rating, or null when its prof has no rating
 */
export function withRatings(
  sectionsById: Record<string, Section>,
  ratings: Rating[],
): Record<string, Section> {
  const ratingsByProf = new Map(ratings.map((r) => [r.prof, r]));
  return Object.fromEntries(
    Object.entries(sectionsById).map(([id, section]) => [
      id,
      {
        ...section,
        leclabs: section.leclabs.map((leclab) => ({
          ...leclab,
          rating: ratingsByProf.get(leclab.prof) ?? null,
        })),
      },
    ]),
  );
}
