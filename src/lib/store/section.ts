import { convexQuery } from "@convex-dev/react-query";
import { createServerOnlyFn } from "@tanstack/react-start";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { api } from "convex/_generated/api";
import type { OfficialSemesterPeriod } from "convex/schedules/semester";
import { useDeferredValue, useMemo } from "react";
import { ZodError } from "zod";
import { useUserUploads } from "src/hooks/useUserUploads";
import { sectionsPath } from "src/lib/sections-url";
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

async function fetchSections(url: string, signal?: AbortSignal) {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`Failed to fetch sections (${res.status})`);
  }

  return SectionByIdSchema.parse(await res.json());
}

/**
 * The origin whose CDN the server fetches the sections from: the production
 * domain, a fixed one so a request's Host header can't pick what is cached for
 * every request. Elsewhere (local, previews behind Vercel's deployment
 * protection) the server fetches from Convex
 * */
const cdnOrigin = createServerOnlyFn(() =>
  process.env.VERCEL_ENV === "production" &&
  process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : null,
);

/**
 * Longest wait for the CDN's copy. Short: on a miss the route itself waits on
 * Convex, falling back to Convex directly is the better bet by then
 * */
const CDN_FETCH_TIMEOUT_MS = 8_000;
/**
 * Longest wait for Convex. The download is shared by every request for that
 * source, a hung one would hold them all
 * */
const CONVEX_FETCH_TIMEOUT_MS = 15_000;
/**
 * How long the server skips the CDN after it failed, e.g. the production
 * domain challenges or doesn't serve the route: each request would pay the
 * failed round trip first
 * */
const CDN_BACKOFF_MS = 5 * 60_000;
let cdnFailedAt = -Infinity;

/**
 * On the server: the sections from the production CDN, from Convex if it
 * fails. A new or cold-started function has an empty {@link serverSections}.
 * Each attempt has its own timeout, a slow CDN leaves Convex its full time
 * */
async function fetchSectionsFromCdn(source: SectionsSource) {
  const origin = cdnOrigin();

  if (origin && Date.now() - cdnFailedAt > CDN_BACKOFF_MS) {
    try {
      return await fetchSections(
        new URL(sectionsPath(source.storageId), origin).toString(),
        AbortSignal.timeout(CDN_FETCH_TIMEOUT_MS),
      );
    } catch (error) {
      if (error instanceof ZodError) {
        // the same file from Convex won't parse either
        throw error;
      }
      cdnFailedAt = Date.now();
      console.warn(
        `Failed to fetch sections from the CDN, skipping it for ${CDN_BACKOFF_MS / 60_000} minutes`,
        error,
      );
    }
  }

  return fetchSections(
    source.storageUrl,
    AbortSignal.timeout(CONVEX_FETCH_TIMEOUT_MS),
  );
}

/** Most sources whose sections the server keeps */
const SERVER_CACHE_SIZE = 4;

/**
 * Server only: the sections of each storage file. Every request has its own
 * query client, each request downloaded and parsed the whole file again before
 * it could render. A Convex storage URL is a file that never changes
 * */
const serverSections = new Map<
  string,
  Promise<RawSectionStore["sectionsById"]>
>();

function fetchSectionsOnServer(source: SectionsSource) {
  let sections = serverSections.get(source.storageId);

  if (!sections) {
    // not aborted with a request, other requests may wait for it. On timeout
    // it rejects and is dropped below, the next request downloads it again
    sections = fetchSectionsFromCdn(source);
    serverSections.set(source.storageId, sections);
    sections.catch(() => serverSections.delete(source.storageId));

    if (serverSections.size > SERVER_CACHE_SIZE) {
      const oldest = serverSections.keys().next().value;
      if (oldest !== undefined) {
        serverSections.delete(oldest);
      }
    }
  }

  return sections;
}

/**
 * The query options for the sections of the given source.
 * null means there is no official upload yet
 * */
export function sectionStoreQueryOptions(source: SectionsSource | null) {
  return queryOptions({
    queryKey: [SECTION_STORE_KEY, source?.id ?? "none", source?.storageId],
    queryFn: async ({ signal }): Promise<RawSectionStore> => {
      if (!source) {
        return EMPTY_SECTION_STORE;
      }

      return {
        semester: source.semester,
        filename: source.displayName,
        sectionsById:
          typeof window === "undefined"
            ? await fetchSectionsOnServer(source)
            : // the CDN-cached copy, see routes/api/sections
              await fetchSections(sectionsPath(source.storageId), signal),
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
 * The store of each fetched data, see {@link toSectionStore}
 * */
const sectionStores = new WeakMap<RawSectionStore, SectionStore>();

/**
 * Builds the store once per fetched data: react-query only memoizes select per
 * observer, and every useSectionStore() caller is an observer, e.g. every block
 * of the schedule. Each would build its own Map of every section
 * */
function toSectionStore(raw: RawSectionStore): SectionStore {
  let store = sectionStores.get(raw);
  if (!store) {
    store = buildSectionStore(raw);
    sectionStores.set(raw, store);
  }
  return store;
}

function buildSectionStore(raw: RawSectionStore): SectionStore {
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
 * The query options of the official semester history, for the root loader,
 * {@link useOfficialSemesterHistory} and the query client's defaults.
 *
 * Kept even while unused: only the saved schedules use it, with the default
 * gcTime it was dropped 5 minutes after leaving them, and opening them again
 * suspended while it was fetched again. It is small.
 *
 * The gcTime here only applies to a query built with these options: the query
 * hydrated from the server render is built with the client's defaults, so it
 * is also set as this query's default, see router.tsx
 * */
export const officialSemesterHistoryQueryOptions = () => ({
  ...convexQuery(api.uploads.queries.getOfficialSemesterHistory, {}),
  gcTime: Infinity,
});

/**
 * The official uploads, oldest first, to tell which semester the schedules
 * without one are for
 * */
export function useOfficialSemesterHistory(): OfficialSemesterPeriod[] {
  return useSuspenseQuery(officialSemesterHistoryQueryOptions()).data;
}

/**
 * The section store. Keeps showing the previous data while a newly selected
 * source loads instead of suspending
 * */
export function useSectionStore(): SectionStore {
  const source = useDeferredValue(useSectionsSource());
  return useSuspenseQuery(sectionStoreQueryOptions(source)).data;
}
