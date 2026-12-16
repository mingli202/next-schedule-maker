import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { useLatest } from "src/hooks/useLatest";
import { capture } from "src/lib/analytics";
import { getNextAvailableColorIndex } from "src/lib/colors";
import isValidAdditionToSchedule from "src/lib/schedule/isValidAdditionToSchedule";
import { searchOfAddedSection } from "src/lib/search-analytics";
import { useSectionStore } from "src/lib/store/section";

type Options = {
  /** 1-based position of the section in the search results, for analytics */
  resultPosition?: number;
};

export function useSectionInSearchHelper(
  sectionId: string,
  { resultPosition }: Options = {},
) {
  const navigate = useNavigate({ from: "/editor" });

  const savedSections = useSearch({
    from: "/editor",
    select: (p) => p.sections,
  });

  const { sectionsById } = useSectionStore();

  // read when clicked, so they never change the callbacks' identity
  const analytics = useLatest({
    sectionCount: savedSections.length,
    resultPosition,
  });

  const section = sectionsById.get(sectionId);
  const sections = useMemo(
    () =>
      savedSections
        .map((s) => sectionsById.get(s.sectionId))
        .filter((s) => !!s),
    [savedSections, sectionsById],
  );

  const isSectionIncluded = useCallback(
    () => savedSections.some((s) => s.sectionId === section?.id),
    [savedSections, section],
  );

  const canAddSection = useCallback(() => {
    if (!section) {
      return false;
    }

    return isValidAdditionToSchedule(section, sections);
  }, [section, sections]);

  const addSection = useCallback(() => {
    if (!section) {
      return;
    }

    if (canAddSection()) {
      capture("section_added", {
        section_id: section.id,
        course_code: section.code,
        section_count: analytics.current.sectionCount + 1,
        origin: "search",
        result_position: analytics.current.resultPosition,
        ...searchOfAddedSection(),
      });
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
          previewSectionId:
            prev.previewSectionId === undefined ? undefined : "none",
        }),
      });
    }
  }, [section, navigate, canAddSection, analytics]);

  const removeSection = useCallback(() => {
    capture("section_removed", {
      section_id: sectionId,
      section_count: analytics.current.sectionCount - 1,
      origin: "search",
    });
    navigate({
      to: ".",
      search: (prev) => ({
        ...prev,
        sections: prev.sections.filter(
          (section) => section.sectionId !== sectionId,
        ),
      }),
    });
  }, [sectionId, navigate, analytics]);

  return {
    addSection,
    isSectionIncluded,
    canAddSection,
    removeSection,
  } as const;
}
