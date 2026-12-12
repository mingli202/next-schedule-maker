import { convexQuery } from "@convex-dev/react-query";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { api } from "convex/_generated/api";
import type { CurrentSemester } from "convex/schedules/semester";
import { useDeferredValue, useMemo } from "react";
import { ZodError } from "zod";
import { useUserUploads } from "src/hooks/useUserUploads";
import { SectionByIdSchema, type SectionStore } from "src/types";
import type { Section } from "src/types/generated";
import {
  OFFICIAL_SOURCE_KEY,
  officialToSource,
  type SectionsSource,
  type SourceKey,
  useDataSourceStore,
  userUploadToSource,
} from "./data-source";

const SECTION_STORE_KEY = "section-store";

/** Plain JSON so the cache can be dehydrated during SSR */
type RawSectionStore = {
  semester: string;
  filename: string;
  sectionsById: Record<string, Section>;
};

const EMPTY_SECTION_STORE: RawSectionStore = {
  semester: "No data",
  filename: "no official upload yet",
  sectionsById: {},
};

/**
 * The query options for the sections of the given source.
 * null means there is no official upload yet
 * */
export function sectionStoreQueryOptions(source: SectionsSource | null) {
  return queryOptions({
    queryKey: [SECTION_STORE_KEY, source?.id ?? "none", source?.storageUrl],
    queryFn: async ({ signal }): Promise<RawSectionStore> => {
      if (!source) {
        return EMPTY_SECTION_STORE;
      }

      const res = await fetch(source.storageUrl, { signal });
      if (!res.ok) {
        throw new Error(`Failed to fetch sections (${res.status})`);
      }

      return {
        semester: source.semester,
        filename: source.displayName,
        sectionsById: SectionByIdSchema.parse(await res.json()),
      };
    },
    select: toSectionStore,
    staleTime: Infinity,
    // a schema mismatch won't fix itself on retry
    retry: (count, error) => !(error instanceof ZodError) && count < 5,
    retryDelay: (count) => {
      // exponential backoff + random jitter
      const base = Math.min(1000 * 2 ** count, 30_000);
      return base + (base * (Math.random() - 0.5)) / 5;
    },
  });
}

/**
 * module level so react-query memoizes the select result
 * */
function toSectionStore(raw: RawSectionStore): SectionStore {
  const sections = Object.entries(raw.sectionsById);

  return {
    semester: raw.semester,
    filename: raw.filename,
    sectionsById: new Map(sections),
    professors: new Set(
      sections
        .flatMap(([, section]) => section.leclabs.map((leclab) => leclab.prof))
        .filter((prof) => prof.trim() !== ""),
    ),
  };
}

/**
 * The latest official upload as a source, null if there is none
 * */
export function useLatestOfficialSource(): SectionsSource | null {
  const { data } = useSuspenseQuery(
    convexQuery(api.uploads.queries.getLatestOfficialUploadData, {}),
  );
  return useMemo(() => (data ? officialToSource(data) : null), [data]);
}

/**
 * The currently selected source, falling back to the official one when the
 * selected upload is unavailable. Identity is stable across renders
 * */
export function useSectionsSource(): SectionsSource | null {
  const selection = useDataSourceStore((s) => s.selection);
  const official = useLatestOfficialSource();
  const userUploads = useUserUploads();

  return useMemo(() => {
    if (selection.type === "upload") {
      const found = userUploads?.find(
        (u) => u.userUploadId === selection.userUploadId,
      );
      if (found) {
        return userUploadToSource(found);
      }
    }
    return official;
  }, [selection, official, userUploads]);
}

/**
 * The key of the source the section store currently shows. Deferred like
 * useSectionStore so it never runs ahead of the sections while a newly
 * selected source loads
 * */
export function useSectionsSourceKey(): SourceKey {
  return useDeferredValue(useSectionsSource())?.key ?? OFFICIAL_SOURCE_KEY;
}

/**
 * The semester of the source the section store currently shows. Deferred like
 * useSectionStore
 * */
export function useSectionsSemester(): string {
  return (
    useDeferredValue(useSectionsSource())?.semester ??
    EMPTY_SECTION_STORE.semester
  );
}

/**
 * The semester of the latest official upload and since when it is the
 * current one, null if there is no official upload
 * */
export function useCurrentOfficialSemester(): CurrentSemester | null {
  return useSuspenseQuery(
    convexQuery(api.uploads.queries.getCurrentSemester, {}),
  ).data;
}

/**
 * The section store. Keeps showing the previous data while a newly selected
 * source loads instead of suspending
 * */
export function useSectionStore(): SectionStore {
  const source = useDeferredValue(useSectionsSource());
  return useSuspenseQuery(sectionStoreQueryOptions(source)).data;
}
