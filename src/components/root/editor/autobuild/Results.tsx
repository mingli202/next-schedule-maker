import { useNavigate } from "@tanstack/react-router";
import { memo, useCallback, useMemo } from "react";
import { type Components, Virtuoso } from "react-virtuoso";
import Button from "src/components/Button";
import { useSavedSchedule } from "src/hooks";
import {
  useSectionsSemester,
  useSectionsSourceKey,
} from "src/lib/store/section";
import { cn } from "src/lib/utils";
import type { SavedSection } from "src/types/schedule";
import Schedule from "./Schedule";

const Footer = memo((props: { returnFn: () => void }) => {
  const { returnFn } = props;

  return (
    <div className="bg-background">
      <Button variant="special" className="w-fit" onClick={returnFn}>
        Return
      </Button>
    </div>
  );
});

const NoResult = memo(() => <p>No schedule can be made.</p>);

type ScheduleAction = (
  action: "selected" | "saved",
  index: number,
  sectionCount: number,
) => void;

type SaveSchedule = (schedule: SavedSection[], index: number) => void;

const MemoizedSchedule = memo(
  ({
    index,
    schedule,
    onScheduleAction,
    saveSchedule,
  }: {
    index: number;
    schedule: SavedSection[];
    onScheduleAction: ScheduleAction;
    saveSchedule: SaveSchedule;
  }) => {
    const navigate = useNavigate({ from: "/editor/autobuild" });

    const onScheduleSelected = useCallback(() => {
      onScheduleAction("selected", index, schedule.length);
      navigate({
        search: (prev) => ({
          ...prev,
          sections: schedule,
        }),
      });
    }, [navigate, schedule, onScheduleAction, index]);

    const onScheduleSaved = useCallback(
      (schedule: SavedSection[]) => saveSchedule(schedule, index),
      [saveSchedule, index],
    );

    return (
      <div className={cn(index !== 0 && "pt-2")}>
        <Schedule
          index={index}
          schedule={schedule}
          onScheduleSelected={onScheduleSelected}
          onScheduleSaved={onScheduleSaved}
        />
      </div>
    );
  },
);

type Props = {
  generatedSchedules: SavedSection[][];
  onReturn: () => void;
  onScroll: (topScrollIndex: number) => void;
  /** a generated schedule was selected or saved, for analytics */
  onScheduleAction: ScheduleAction;
  initialScroll: number;
};

export default memo(
  ({
    generatedSchedules,
    onReturn,
    onScroll,
    onScheduleAction,
    initialScroll,
  }: Props) => {
    // once for the whole list instead of once per shown schedule, it reads
    // indexedDb and subscribes to the saved schedules query
    const { setSavedSchedule } = useSavedSchedule();
    const sourceKey = useSectionsSourceKey();
    const semester = useSectionsSemester();

    const saveSchedule = useCallback<SaveSchedule>(
      (schedule, index) => {
        onScheduleAction("saved", index, schedule.length);
        setSavedSchedule(
          {
            sections: schedule,
            name: "Untitled",
            source: sourceKey,
            semester,
          },
          { origin: "autobuild", result_index: index },
        );
      },
      [setSavedSchedule, sourceKey, semester, onScheduleAction],
    );

    const components: Components<
      {
        sectionId: string;
        colorIndex: number;
      }[]
    > = useMemo(
      () => ({
        EmptyPlaceholder: () => <NoResult />,
        Header: () => (
          <div>{generatedSchedules.length} schedules generated</div>
        ),
      }),
      [generatedSchedules.length],
    );

    return (
      <>
        <Virtuoso
          components={components}
          initialTopMostItemIndex={initialScroll}
          style={{ overflowX: "hidden", width: "100%" }}
          data={generatedSchedules}
          rangeChanged={(range) => onScroll(range.startIndex)}
          overscan={200}
          itemContent={(index, schedule) => (
            <MemoizedSchedule
              index={index}
              schedule={schedule}
              onScheduleAction={onScheduleAction}
              saveSchedule={saveSchedule}
            />
          )}
        />
        <Footer returnFn={onReturn} />
      </>
    );
  },
);
