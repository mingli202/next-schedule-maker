import { useNavigate } from "@tanstack/react-router";
import { createContext, useCallback, useContext } from "react";
import { useLatest } from "src/hooks/useLatest";
import { capture } from "src/lib/analytics";
import { getNextAvailableColorIndex } from "src/lib/colors";
import isValidAdditionToSchedule from "src/lib/schedule/isValidAdditionToSchedule";
import { searchOfAddedSection } from "src/lib/search-analytics";
import { usePreviewStore } from "src/lib/store/preview";
import type { Section } from "src/types/generated";
import type { SavedSection } from "src/types/schedule";

/**
 * The current schedule, provided once by the search results instead of every
 * result subscribing to the URL and the section store
 * */
export const ScheduleInSearchContext = createContext<{
  savedSections: SavedSection[];
  /** the sections of savedSections */
  scheduleSections: Section[];
} | null>(null);

type Options = {
  /** 1-based position of the section in the search results, for analytics */
  resultPosition?: number;
};

export function useSectionInSearchHelper(
  section: Section,
  { resultPosition }: Options = {},
) {
  const navigate = useNavigate({ from: "/editor" });
  const schedule = useContext(ScheduleInSearchContext);
  if (!schedule) {
    throw new Error("useSectionInSearchHelper needs a ScheduleInSearchContext");
  }
  const { savedSections, scheduleSections } = schedule;

  const isSectionIncluded = savedSections.some(
    (s) => s.sectionId === section.id,
  );
  const canAddSection = isValidAdditionToSchedule(section, scheduleSections);

  // read when clicked, so they never change the callbacks' identity
  const analyticsRef = useLatest({
    sectionCount: savedSections.length,
    resultPosition,
  });

  const addSection = useCallback(() => {
    if (!canAddSection) {
      return;
    }

    capture("section_added", {
      section_id: section.id,
      course_code: section.code,
      section_count: analyticsRef.current.sectionCount + 1,
      origin: "search",
      result_position: analyticsRef.current.resultPosition,
      ...searchOfAddedSection(),
    });
    // the added section is on the schedule now, stop previewing it
    usePreviewStore.getState().setPreviewedSectionId(null);
    navigate({
      to: ".",
      search: (prev) => ({
        ...prev,
        sections: [
          ...prev.sections,
          {
            sectionId: section.id,
            colorIndex: getNextAvailableColorIndex(prev.sections),
          },
        ],
      }),
      // stay where the result is, on phones the page scrolls
      resetScroll: false,
    });
  }, [section, navigate, canAddSection, analyticsRef]);

  const removeSection = useCallback(() => {
    capture("section_removed", {
      section_id: section.id,
      section_count: analyticsRef.current.sectionCount - 1,
      origin: "search",
    });
    navigate({
      to: ".",
      search: (prev) => ({
        ...prev,
        sections: prev.sections.filter(
          (saved) => saved.sectionId !== section.id,
        ),
      }),
      resetScroll: false,
    });
  }, [section.id, navigate, analyticsRef]);

  return {
    addSection,
    isSectionIncluded,
    canAddSection,
    removeSection,
  } as const;
}
