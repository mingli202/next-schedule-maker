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
 * Copies of the given sections with each leclab's rating set from
 * `ratingsByProf`, or null when its prof has no rating
 */
export function withRatings(
  sectionsById: Record<string, Section>,
  ratingsByProf: Record<string, Rating>,
): Record<string, Section> {
  return Object.fromEntries(
    Object.entries(sectionsById).map(([id, section]) => [
      id,
      {
        ...section,
        leclabs: section.leclabs.map((leclab) => ({
          ...leclab,
          rating: ratingsByProf[leclab.prof] ?? null,
        })),
      },
    ]),
  );
}
