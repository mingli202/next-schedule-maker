import { useConvexAuth } from "@convex-dev/react-query";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { semesterOfSchedule } from "convex/schedules/semester";
import type { SavedSchedule, SavedScheduleInput } from "convex/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCapture, useIndexedDb } from "src/hooks";
import {
  useOfficialSemesterHistory,
  useSectionsSemester,
} from "src/lib/store/section";
import { captureClientException, posthogLogger } from "src/lib/posthog-logger";
import { IndexedDbKey } from "src/lib/storageKeys";
import { generateId } from "src/lib/utils";
import type { IndexedDbRecordWithoutKey } from "src/types/indexedDb";

const SAVED_SCHEDULES_KEY = IndexedDbKey.SAVED_SCHEDULES_STORE;

type ScheduleIdMap = Record<string, Id<"schedules">>;

function toSavedSchedule(
  id: string,
  schedule: SavedScheduleInput,
  name: string,
  source: string,
): SavedSchedule {
  return {
    id,
    creationTime: Date.now(),
    name,
    source,
    semester: schedule.semester,
    sections: schedule.sections,
  };
}

function mergeAuthenticatedSchedules(
  serverSchedules: SavedSchedule[] | null | undefined,
  pendingSchedules: SavedSchedule[],
  clientToServerIdMap: ScheduleIdMap,
) {
  const serverToClientIdMap = new Map<string, string>(
    Object.entries(clientToServerIdMap).map(([clientId, serverId]) => [
      serverId,
      clientId,
    ]),
  );

  const normalizedServerSchedules = (serverSchedules ?? []).map((schedule) => {
    const aliasedId = serverToClientIdMap.get(schedule.id);

    return aliasedId
      ? {
          ...schedule,
          id: aliasedId,
        }
      : schedule;
  });

  const serverIds = new Set(
    normalizedServerSchedules.map((schedule) => schedule.id),
  );
  const remainingPending = pendingSchedules.filter(
    (schedule) => !serverIds.has(schedule.id),
  );

  return [...normalizedServerSchedules, ...remainingPending];
}

function pruneResolvedPendingSchedules(
  pendingSchedules: SavedSchedule[],
  serverSchedules: SavedSchedule[] | null | undefined,
  clientToServerIdMap: ScheduleIdMap,
) {
  if (pendingSchedules.length === 0 || !serverSchedules) {
    return pendingSchedules;
  }

  const serverIds = new Set(serverSchedules.map((schedule) => schedule.id));

  return pendingSchedules.filter((schedule) => {
    const mappedServerId = clientToServerIdMap[schedule.id];

    if (!mappedServerId) {
      return true;
    }

    return !serverIds.has(mappedServerId);
  });
}

/**
 * Loads saved schedules from Convex when authenticated, otherwise uses IndexedDB.
 * Only the schedules for the semester of the current sections are returned.
 * @returns the schedules, a setter and deleter
 * */
export function useSavedSchedule() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const capture = useCapture();
  const semester = useSectionsSemester();
  const officialSemesterHistory = useOfficialSemesterHistory();

  const [pendingSchedules, setPendingSchedules] = useState<SavedSchedule[]>([]);
  const [clientToServerIdMap, setClientToServerIdMap] = useState<ScheduleIdMap>(
    {},
  );
  const pendingDeleteOnCreateRef = useRef(new Set<string>());

  const [isLocalLoaded, setIsLocalLoaded] = useState(false);
  const {
    value: localSavedSchedules,
    set: setLocalSavedSchedules,
    error: localSavedSchedulesError,
  } = useIndexedDb(
    IndexedDbKey.SAVED_SCHEDULES_STORE,
    SAVED_SCHEDULES_KEY,
    () => setIsLocalLoaded(true),
  );

  /** where the schedules are saved, for analytics */
  const storage = isAuthenticated ? "cloud" : "local";

  const schedulesQuery = useQuery(
    api.schedules.queries.getSchedules,
    isAuthenticated ? {} : "skip",
  );

  const createSchedule = useMutation(api.schedules.mutations.createSchedule);

  const updateSchedule = useMutation(
    api.schedules.mutations.updateSchedule,
  ).withOptimisticUpdate((localStore, args) => {
    const schedules = localStore.getQuery(
      api.schedules.queries.getSchedules,
      {},
    );

    if (!schedules) {
      return;
    }

    localStore.setQuery(
      api.schedules.queries.getSchedules,
      {},
      schedules.map((schedule) =>
        schedule.id === args.scheduleId
          ? {
              ...schedule,
              ...(args.name !== undefined ? { name: args.name } : {}),
              ...(args.source !== undefined ? { source: args.source } : {}),
            }
          : schedule,
      ),
    );
  });

  const removeSchedule = useMutation(
    api.schedules.mutations.deleteSchedule,
  ).withOptimisticUpdate((localStore, args) => {
    const schedules = localStore.getQuery(
      api.schedules.queries.getSchedules,
      {},
    );

    if (!schedules) {
      return;
    }

    localStore.setQuery(
      api.schedules.queries.getSchedules,
      {},
      schedules.filter((schedule) => schedule.id !== args.scheduleId),
    );
  });

  const resolveScheduleId = useCallback(
    (scheduleId: string) =>
      clientToServerIdMap[scheduleId] ?? (scheduleId as Id<"schedules">),
    [clientToServerIdMap],
  );

  const isPendingOnlyScheduleId = useCallback(
    (scheduleId: string) =>
      pendingSchedules.some((schedule) => schedule.id === scheduleId) &&
      !clientToServerIdMap[scheduleId],
    [pendingSchedules, clientToServerIdMap],
  );

  const setSavedSchedule = useCallback(
    /**
     * @param analytics extra properties of the `schedule_saved` event, e.g.
     * where the schedule was saved from
     * */
    (schedule: SavedScheduleInput, analytics?: Record<string, unknown>) => {
      const name = schedule.name ?? "Untitled";
      const source = schedule.source ?? "default";

      if (isLoading) {
        return;
      }

      // captured once saved, a failed cloud save is not a save
      const captureSaved = () =>
        capture("schedule_saved", {
          source,
          semester: schedule.semester,
          section_count: schedule.sections.length,
          is_authenticated: isAuthenticated,
          storage,
          ...analytics,
        });

      if (isAuthenticated) {
        const clientScheduleId = generateId();

        setPendingSchedules((prev) => [
          ...prev,
          toSavedSchedule(clientScheduleId, schedule, name, source),
        ]);

        void createSchedule({
          name,
          source,
          semester: schedule.semester,
          sections: schedule.sections,
        })
          .then((createdScheduleId) => {
            if (!createdScheduleId) {
              setPendingSchedules((prev) =>
                prev.filter((s) => s.id !== clientScheduleId),
              );
              return;
            }

            captureSaved();

            if (pendingDeleteOnCreateRef.current.has(clientScheduleId)) {
              pendingDeleteOnCreateRef.current.delete(clientScheduleId);
              setPendingSchedules((prev) =>
                prev.filter((s) => s.id !== clientScheduleId),
              );
              void removeSchedule({
                scheduleId: createdScheduleId,
              });
              return;
            }

            setClientToServerIdMap((prev) => ({
              ...prev,
              [clientScheduleId]: createdScheduleId,
            }));
          })
          .catch((error) => {
            captureClientException(error, { action: "save_schedule" });
            posthogLogger.warn("saving schedule to server failed", {
              source,
              semester: schedule.semester,
              section_count: schedule.sections.length,
            });
            setPendingSchedules((prev) =>
              prev.filter((s) => s.id !== clientScheduleId),
            );
          });
        return;
      }

      const id = generateId();
      const now = Date.now();

      void setLocalSavedSchedules((prev) => {
        const savedSchedules = prev?.savedSchedules ?? [];

        return {
          savedSchedules: [
            ...savedSchedules,
            {
              ...schedule,
              id,
              creationTime: now,
            },
          ],
        } satisfies IndexedDbRecordWithoutKey<"saved-schedules-store">;
      }).then((saved) => {
        // a failed write is lost on reload, it is not a save
        if (saved) {
          captureSaved();
        }
      });
    },
    [
      capture,
      createSchedule,
      isAuthenticated,
      isLoading,
      removeSchedule,
      setLocalSavedSchedules,
      storage,
    ],
  );

  const updateSavedScheduleName = useCallback(
    (scheduleId: string, name: string) => {
      if (isLoading) {
        return;
      }

      capture("saved_schedule_renamed", {
        is_authenticated: isAuthenticated,
        storage,
      });

      if (isAuthenticated) {
        if (isPendingOnlyScheduleId(scheduleId)) {
          setPendingSchedules((prev) =>
            prev.map((schedule) =>
              schedule.id === scheduleId ? { ...schedule, name } : schedule,
            ),
          );
          return;
        }

        updateSchedule({
          name,
          scheduleId: resolveScheduleId(scheduleId),
        });
        return;
      }

      setLocalSavedSchedules((oldSchedules) => {
        if (!oldSchedules) {
          return null;
        }

        return {
          savedSchedules: oldSchedules.savedSchedules.map((s) =>
            s.id === scheduleId
              ? {
                  ...s,
                  name,
                }
              : s,
          ),
        } satisfies IndexedDbRecordWithoutKey<"saved-schedules-store">;
      });
    },
    [
      capture,
      isLoading,
      isAuthenticated,
      isPendingOnlyScheduleId,
      resolveScheduleId,
      updateSchedule,
      setLocalSavedSchedules,
      storage,
    ],
  );

  const deleteSavedSchedule = useCallback(
    (scheduleId: string) => {
      if (isLoading) {
        return;
      }

      capture("saved_schedule_deleted", {
        is_authenticated: isAuthenticated,
        storage,
      });

      if (isAuthenticated) {
        if (isPendingOnlyScheduleId(scheduleId)) {
          pendingDeleteOnCreateRef.current.add(scheduleId);
          setPendingSchedules((prev) =>
            prev.filter((s) => s.id !== scheduleId),
          );
          return;
        }

        removeSchedule({
          scheduleId: resolveScheduleId(scheduleId),
        });
        return;
      }

      setLocalSavedSchedules((prev) => {
        const savedSchedules = prev?.savedSchedules ?? [];

        return {
          key: SAVED_SCHEDULES_KEY,
          updatedAt: Date.now(),
          savedSchedules: savedSchedules.filter((s) => s.id !== scheduleId),
        };
      });
    },
    [
      capture,
      isAuthenticated,
      isLoading,
      isPendingOnlyScheduleId,
      resolveScheduleId,
      removeSchedule,
      setLocalSavedSchedules,
      storage,
    ],
  );

  const localSchedules: SavedSchedule[] =
    localSavedSchedules?.savedSchedules ?? [];

  useEffect(() => {
    if (!isAuthenticated) {
      return;
    }

    setPendingSchedules((prev) =>
      pruneResolvedPendingSchedules(prev, schedulesQuery, clientToServerIdMap),
    );
  }, [isAuthenticated, schedulesQuery, clientToServerIdMap]);

  const allSchedules = useMemo(
    () =>
      isAuthenticated
        ? mergeAuthenticatedSchedules(
            schedulesQuery,
            pendingSchedules,
            clientToServerIdMap,
          )
        : localSchedules,
    [
      isAuthenticated,
      localSchedules,
      schedulesQuery,
      clientToServerIdMap,
      pendingSchedules,
    ],
  );

  const schedules = useMemo(
    () =>
      allSchedules.filter(
        (schedule) =>
          semesterOfSchedule(schedule, officialSemesterHistory) === semester,
      ),
    [allSchedules, officialSemesterHistory, semester],
  );

  const isInitialLoading =
    isLoading || (isAuthenticated && schedulesQuery === undefined);

  return {
    schedules,
    /** every saved schedule, of any semester, for analytics */
    allScheduleCount: allSchedules.length,
    storage,
    /** the schedules are loaded, local ones included, for analytics */
    isFullyLoaded: !isInitialLoading && (isAuthenticated || isLocalLoaded),
    setSavedSchedule,
    deleteSavedSchedule,
    updateSavedScheduleName,
    isLoading: isInitialLoading,
    error: localSavedSchedulesError,
  } as const;
}
