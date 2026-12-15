import { useNavigate, useSearch } from "@tanstack/react-router";
import type { SavedSchedule } from "convex/types";
import { useCallback, useEffect } from "react";
import { Button, PageLoading } from "src/components";
import SavedList from "src/components/SavedList";
import { useCapture, useSavedSchedule } from "src/hooks";
import { isSameSourceKey } from "src/lib/store/data-source";
import {
  useSectionsSemester,
  useSectionsSourceKey,
} from "src/lib/store/section";
import { CurrentScheduleSectionsLegend } from "./CurrentScheduleSectionsLegend";
import { LoginIndicator } from "./LoginIndicator";

const DAY_MS = 24 * 60 * 60 * 1000;

/** `saved_schedules_viewed` is captured once per page load */
let hasCapturedSavedSchedulesViewed = false;

export default function SavedSchedules() {
  const navigate = useNavigate({ from: "/editor/saved" });

  const currentSections = useSearch({
    from: "/editor/saved",
    select: (s) => s.sections,
  });

  const {
    schedules,
    updateSavedScheduleName,
    deleteSavedSchedule,
    setSavedSchedule,
    isLoading,
    isFullyLoaded,
    allScheduleCount,
    storage,
  } = useSavedSchedule();
  const sourceKey = useSectionsSourceKey();
  const semester = useSectionsSemester();
  const capture = useCapture();

  useEffect(() => {
    if (!isFullyLoaded || hasCapturedSavedSchedulesViewed) {
      return;
    }

    hasCapturedSavedSchedulesViewed = true;
    capture("saved_schedules_viewed", {
      storage,
      schedule_count: allScheduleCount,
      current_semester_count: schedules.length,
      other_semester_count: allScheduleCount - schedules.length,
    });
  }, [isFullyLoaded, capture, storage, allScheduleCount, schedules.length]);

  const handleClick = useCallback(() => {
    setSavedSchedule(
      {
        name: "Untitled",
        source: sourceKey,
        semester,
        sections: currentSections,
      },
      { origin: "manual" },
    );
  }, [currentSections, setSavedSchedule, sourceKey, semester]);

  const handleSavedScheduleSelect = useCallback(
    (schedule: SavedSchedule) => {
      capture("saved_schedule_loaded", {
        storage,
        section_count: schedule.sections.length,
        is_same_source: isSameSourceKey(schedule.source, sourceKey),
        schedule_age_days: Math.floor(
          (Date.now() - schedule.creationTime) / DAY_MS,
        ),
      });
      navigate({
        to: ".",
        search: (prev) => ({
          ...prev,
          sections: schedule.sections,
        }),
      });
    },
    [navigate, capture, storage, sourceKey],
  );

  if (isLoading) {
    return <PageLoading />;
  }

  return (
    <div className="relative flex h-full w-full flex-col gap-2">
      <div className="flex w-full shrink-0 justify-center pt-2">
        <Button
          variant="special"
          className="w-fit text-sm"
          onClick={handleClick}
          disableScaleEffect
        >
          Save Current Schedule
        </Button>
      </div>

      <SavedList
        onScheduleSelect={handleSavedScheduleSelect}
        onScheduleDelete={deleteSavedSchedule}
        onScheduleNameChange={updateSavedScheduleName}
        savedSchedules={schedules}
      />

      <LoginIndicator />

      <CurrentScheduleSectionsLegend />
    </div>
  );
}
