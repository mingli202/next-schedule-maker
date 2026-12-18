import type { Id } from "convex/_generated/dataModel";
import type { OfficialUploadData, UserUploadData } from "convex/types";
import { LocalStorageKey } from "src/lib/storageKeys";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export type DataSourceSelection =
  { type: "official" } | { type: "upload"; userUploadId: Id<"userUploads"> };

export const OFFICIAL_SOURCE_KEY = "official";
export type SourceKey = typeof OFFICIAL_SOURCE_KEY | `upload:${string}`;

/** Everything needed to fetch + label one sections dataset */
export type SectionsSource = {
  /** saved-schedule source tag */
  key: SourceKey;
  /** react-query cache id */
  id: Id<"officialUploads"> | Id<"userUploads">;
  /** the sections file, see routes/api/sections */
  storageId: Id<"_storage">;
  storageUrl: string;
  semester: string;
  displayName: string;
  comments: string[];
};

/** Schedules saved before data sources existed were tagged "default" */
const LEGACY_OFFICIAL_SOURCE_KEY = "default";

export function toSourceKey(selection: DataSourceSelection): SourceKey {
  return selection.type === "official"
    ? OFFICIAL_SOURCE_KEY
    : `upload:${selection.userUploadId}`;
}

/**
 * Whether the saved source tag refers to the current source
 * */
export function isSameSourceKey(saved: string, current: SourceKey): boolean {
  return (
    saved === current ||
    (saved === LEGACY_OFFICIAL_SOURCE_KEY && current === OFFICIAL_SOURCE_KEY)
  );
}

export function officialToSource(official: OfficialUploadData): SectionsSource {
  return {
    key: OFFICIAL_SOURCE_KEY,
    id: official.officialUploadId,
    storageId: official.storageId,
    storageUrl: official.storageUrl,
    semester: official.semester,
    displayName: official.displayName,
    comments: official.comments,
  };
}

export function userUploadToSource(upload: UserUploadData): SectionsSource {
  return {
    key: `upload:${upload.userUploadId}`,
    id: upload.userUploadId,
    storageId: upload.storageId,
    storageUrl: upload.storageUrl,
    semester: upload.semester,
    displayName: upload.displayName,
    comments: [],
  };
}

interface DataSourceStore {
  selection: DataSourceSelection;
  setSelection: (selection: DataSourceSelection) => void;
}

/**
 * The selected data source, persisted in localStorage.
 * Hydration is manual (see useDataSourceSync) so SSR and the first client
 * render both use the official data.
 * */
export const useDataSourceStore = create<DataSourceStore>()(
  persist(
    (set) => ({
      selection: { type: "official" },
      setSelection: (selection) => set({ selection }),
    }),
    {
      name: LocalStorageKey.DATA_SOURCE,
      storage: createJSONStorage(() => localStorage),
      skipHydration: true,
      partialize: (s) => ({ selection: s.selection }),
    },
  ),
);
