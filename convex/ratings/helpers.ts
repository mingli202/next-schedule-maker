import type { Rating, Section } from "../types.generated";

/**
 * Every prof teaching one of the given sections
 */
export function profsOf(sectionsById: Record<string, Section>): string[] {
  return Object.values(sectionsById).flatMap((section) =>
    section.leclabs.map((leclab) => leclab.prof),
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
