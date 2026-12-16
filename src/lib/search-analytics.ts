import type { QueryKeywordMatch, QueryRule } from "src/lib/schedule/filterDown";
import { generateId } from "src/lib/utils";
import type { SearchSectionParams } from "src/types/schedule";

type Capture = (event: string, properties?: Record<string, unknown>) => void;

/** how long a search must stay unchanged to count, live search runs per keystroke */
const SETTLE_MS = 1500;
/** a new search this soon after one with no section added refines it */
const REFINE_WINDOW_MS = 60_000;

/** the filters of the filter page, the general query q excluded */
const filterKeys = [
  "course",
  "domain",
  "code",
  "title",
  "prof",
  "ratingMin",
  "ratingMax",
  "scoreMin",
  "scoreMax",
  "daysOff",
  "timeStart",
  "timeEnd",
  "blended",
  "honours",
] as const satisfies readonly (keyof SearchSectionParams)[];

export type SearchResultsSnapshot = {
  search: SearchSectionParams & { excludeInvalid?: boolean };
  queryMatches: QueryKeywordMatch[];
  resultCount: number;
  isLiveSearch: boolean;
};

type SettledSearch = {
  searchId: string;
  signature: string;
  matchedRules: QueryRule[];
  resultCount: number;
  settledAt: number;
  sectionsAdded: number;
};

let current: SettledSearch | null = null;
let pending: {
  snapshot: SearchResultsSnapshot;
  capture: Capture;
  timer: ReturnType<typeof setTimeout>;
} | null = null;

const filtersUsed = (search: SearchSectionParams) =>
  filterKeys.filter((key) => search[key] !== undefined && search[key] !== "");

/** identifies a search, the sections of the schedule excluded */
const signatureOf = ({ search }: SearchResultsSnapshot) =>
  JSON.stringify([
    search.q?.trim() ?? "",
    ...filterKeys.map((key) => search[key] ?? null),
    search.excludeInvalid ?? false,
  ]);

const isEmptySearch = ({ search }: SearchResultsSnapshot) =>
  !search.q?.trim() && filtersUsed(search).length === 0;

/**
 * Records search results. The search is captured once it stayed unchanged for
 * {@link SETTLE_MS}, or right away when {@link flushSearch} is called, so live
 * search does not capture every keystroke.
 * */
export function onSearchResults(
  capture: Capture,
  snapshot: SearchResultsSnapshot,
) {
  if (pending) {
    clearTimeout(pending.timer);
    pending = null;
  }

  // the search was cleared, searching the same again is a new search
  if (isEmptySearch(snapshot)) {
    current = null;
    return;
  }

  pending = {
    snapshot,
    capture,
    timer: setTimeout(flushSearch, SETTLE_MS),
  };
}

/**
 * Captures the pending search now, e.g. before a section is added from it or
 * when leaving the search page.
 * */
export function flushSearch() {
  if (!pending) {
    return;
  }

  const { snapshot, capture, timer } = pending;
  clearTimeout(timer);
  pending = null;

  const signature = signatureOf(snapshot);

  // the same search ran again, e.g. a section was added with excludeInvalid on
  if (current?.signature === signature) {
    current.resultCount = snapshot.resultCount;
    return;
  }

  const now = Date.now();
  const previous = current;
  const matchedRules = snapshot.queryMatches.map((match) => match.rule);
  const secondsSincePrevious = previous
    ? Math.round((now - previous.settledAt) / 1000)
    : undefined;

  if (
    previous &&
    previous.sectionsAdded === 0 &&
    now - previous.settledAt < REFINE_WINDOW_MS
  ) {
    capture("search_refined", {
      from_search_id: previous.searchId,
      from_rules: previous.matchedRules,
      to_rules: matchedRules,
      from_result_count: previous.resultCount,
      to_result_count: snapshot.resultCount,
      from_was_zero_results: previous.resultCount === 0,
      seconds_between: secondsSincePrevious,
    });
  }

  const searchId = generateId();
  const { search } = snapshot;

  capture("course_search_performed", {
    search_id: searchId,
    has_query: Boolean(search.q?.trim()),
    matched_rules: matchedRules,
    keyword_count: snapshot.queryMatches.length,
    catalog_keywords: snapshot.queryMatches
      .map((match) => match.keyword)
      .filter((keyword) => keyword !== undefined),
    filters_used: filtersUsed(search),
    result_count: snapshot.resultCount,
    is_zero_results: snapshot.resultCount === 0,
    is_live_search: snapshot.isLiveSearch,
    exclude_invalid: search.excludeInvalid ?? false,
    previous_matched_rules: previous?.matchedRules,
    previous_search_sections_added: previous?.sectionsAdded,
    seconds_since_previous_search: secondsSincePrevious,
  });

  current = {
    searchId,
    signature,
    matchedRules,
    resultCount: snapshot.resultCount,
    settledAt: now,
    sectionsAdded: 0,
  };
}

/**
 * Captures the pending search and forgets the current one, when the search page
 * is left. Coming back to the same search is a new visit, so a new search.
 * */
export function endSearchVisit() {
  flushSearch();
  current = null;
}

/**
 * The search a section is being added from, to attach to `section_added`.
 * Counts the addition so the search is not seen as refined afterwards.
 * */
export function searchOfAddedSection() {
  flushSearch();

  if (!current) {
    return undefined;
  }

  current.sectionsAdded += 1;

  return {
    search_id: current.searchId,
    matched_rules: current.matchedRules,
    search_result_count: current.resultCount,
    seconds_since_search: Math.round((Date.now() - current.settledAt) / 1000),
  };
}
