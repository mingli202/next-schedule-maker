import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import {
  Eye,
  Filter,
  Folder,
  Github,
  Info,
  Mail,
  Minus,
  Phone,
  Plus,
  Search,
  Settings,
  Star,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Virtuoso } from "react-virtuoso";
import Button from "src/components/Button";
import SectionCard from "src/components/SectionCard";
import {
  ScheduleInSearchContext,
  useLatest,
  useSectionInSearchHelper,
} from "src/hooks";
import { capture } from "src/lib/analytics";
import {
  endSearchVisit,
  flushSearch,
  onSearchResults,
} from "src/lib/search-analytics";
import { usePreviewStore } from "src/lib/store/preview";
import { useSectionStore } from "src/lib/store/section";
import { onWorkerMessage, postWorkerMessage } from "src/lib/store/worker";
import { cn } from "src/lib/utils";
import type { Section } from "src/types/generated";

/** ids of the searches sent to the worker, unique across mounts */
let searchRequestCount = 0;
// a function: the React Compiler skips components updating module variables
const nextSearchRequestId = () => ++searchRequestCount;

export function SearchResult() {
  const search = useSearch({
    from: "/editor/search",
    select: (search) => ({
      q: search.q,
      course: search.course,
      domain: search.domain,
      code: search.code,
      title: search.title,
      prof: search.prof,
      ratingMin: search.ratingMin,
      ratingMax: search.ratingMax,
      scoreMin: search.scoreMin,
      scoreMax: search.scoreMax,
      daysOff: search.daysOff,
      timeStart: search.timeStart,
      timeEnd: search.timeEnd,
      blended: search.blended,
      honours: search.honours,
      // only searched with excludeInvalid, changing them otherwise is not a
      // reason to search again
      sections: search.excludeInvalid ? search.sections : undefined,
      excludeInvalid: search.excludeInvalid,
    }),
  });

  const isLiveSearch = useSearch({
    from: "/editor/search",
    select: (search) => search.activeSearch === true,
  });

  /** the ids of the matching sections, null until the first search answers */
  const [resultIds, setResultIds] = useState<string[] | null>(null);

  // read when a search is sent, it is not a reason to search again
  const isLiveSearchRef = useLatest(isLiveSearch);
  /** the latest search sent to the worker, older responses are stale */
  const latestRequest = useRef<{
    id: number;
    search: typeof search;
    isLiveSearch: boolean;
  } | null>(null);

  useEffect(() => {
    const unsub = onWorkerMessage("search", (e) => {
      const request = latestRequest.current;
      // a newer search was sent, its response follows
      if (e.requestId !== request?.id) {
        return;
      }

      setResultIds(e.sectionIds);

      onSearchResults({
        search: request.search,
        queryRules: e.queryRules,
        resultCount: e.sectionIds.length,
        isLiveSearch: request.isLiveSearch,
      });
    });

    // capture the last search when leaving the page or closing the tab
    window.addEventListener("pagehide", flushSearch);

    return () => {
      unsub();
      window.removeEventListener("pagehide", flushSearch);
      endSearchVisit();
    };
  }, []);

  // a tapped result stays previewed until a tap elsewhere, as when browsers
  // emulate a mouse leave on the next tap. A mouse only clicks inside the
  // result it previews, its pointer leave stops the preview
  useEffect(() => {
    const { setPreviewedSectionId } = usePreviewStore.getState();

    const onClick = (e: MouseEvent) => {
      const previewedId = usePreviewStore.getState().previewedSectionId;
      // keyboard clicks (detail 0) are not taps
      if (previewedId == null || e.detail === 0) {
        return;
      }
      const tappedId =
        e.target instanceof Element
          ? e.target
              .closest("[data-section-id]")
              ?.getAttribute("data-section-id")
          : undefined;
      if (tappedId !== previewedId) {
        setPreviewedSectionId(null);
      }
    };
    // capture: before a tapped result previews itself
    document.addEventListener("click", onClick, true);

    return () => {
      document.removeEventListener("click", onClick, true);
      // left the search page: the results it previewed are gone
      if (usePreviewStore.getState().previewedSectionId != null) {
        setPreviewedSectionId(null);
      }
    };
  }, []);

  useEffect(() => {
    const id = nextSearchRequestId();
    latestRequest.current = {
      id,
      search,
      isLiveSearch: isLiveSearchRef.current,
    };
    postWorkerMessage({ type: "search", requestId: id, search });
  }, [search, isLiveSearchRef]);

  if (resultIds === null) {
    return null;
  }

  return <Result sectionIds={resultIds} />;
}

function NoResult() {
  return (
    <div className="flex flex-col gap-4 p-4">
      <h3 className="font-heading text-center text-xl">Guidelines</h3>
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Search className="h-4 w-4 shrink-0" /> General search
        </div>
        <div className="flex items-center gap-2">
          <Filter className="h-4 w-4 shrink-0" /> Advanced filtering
        </div>
        <div className="flex items-center gap-2">
          <Star className="h-4 w-4 shrink-0" /> Generate schedules
        </div>
        <div className="flex items-center gap-2">
          <Folder className="h-4 w-4 shrink-0" /> Your saved schedules
        </div>
        <div className="flex items-center gap-2">
          <Settings className="h-4 w-4 shrink-0" /> Some options
        </div>
      </div>
      <div className="bg-secondary h-0.5 w-full rounded-full" />
      <div className="">
        Search by keywords and separate them by a comma. It will attempt to
        search by matching various patterns. Click on the{" "}
        <Info className="inline h-4" /> icon right to the search bar for more
        detail. Examples:
      </div>
      <ul className="list-inside list-disc">
        <li>ENGLISH, 603-200, r{">"}4.5, 10:00-16:00</li>
        <li>HUMA, blended, steven</li>
        <li>bio ii, s{">"}80, WF</li>
      </ul>
      <div className="bg-secondary h-0.5 w-full rounded-full" />
      <p>
        DISCLAIMER: This website is a tool meant to help students plan their
        schedule. It is NOT an official website and you still need to make your
        schedule via OMNIVOX. Moreover, although I try my best to make the
        website as reliable as possible, it is still your responsibility to make
        sure that the info is correct.
      </p>
      <div className="bg-secondary h-0.5 w-full rounded-full" />
      <div className="flex flex-col gap-2">
        <a
          href="https://github.com/mingli202/next-schedule-maker"
          className="group flex items-center gap-2"
          target="_blank"
          rel="noreferrer"
        >
          <Github className="h-4 w-4 shrink-0" />
          <span className="group-hover:underline">Contribute</span>
        </a>
        <div className="group flex items-center gap-2">
          <Phone className="h-4 w-4 shrink-0" />
          <span className="">(514) 586-1268</span>
        </div>
        <div className="group flex items-center gap-2">
          <Mail className="h-4 w-4 shrink-0" />
          <span className="">vincentmingli@gmail.com</span>
        </div>
        <a
          href="https://mingliliu.com"
          className="group flex items-center gap-2"
          target="_blank"
          rel="noreferrer"
        >
          <img
            src="https://avatars.githubusercontent.com/u/126989125?v=4"
            alt="portfolio icon"
            className="h-4 w-4 shrink-0 rounded-full"
          />
          <span className="group-hover:underline">
            Ming Li Liu, 2022-2024 Honours Science
          </span>
        </a>
      </div>
    </div>
  );
}

const MemoizedSectionCard = memo(
  ({ section, index }: { index: number; section: Section }) => {
    const setPreviewedSectionId = usePreviewStore(
      (s) => s.setPreviewedSectionId,
    );
    const isHovered = useRef(false);

    // not touch: a touch "hovers" on tap and "leaves" right after, the
    // preview of a tapped result has to stay while scrolling to the schedule.
    // A pen hovers like a mouse
    const onPointerEnter = useCallback(
      (e: React.PointerEvent) => {
        if (e.pointerType === "touch") {
          return;
        }
        isHovered.current = true;
        setPreviewedSectionId(section.id);
      },
      [setPreviewedSectionId, section.id],
    );

    const onPointerLeave = useCallback(
      (e: React.PointerEvent) => {
        if (e.pointerType === "touch") {
          return;
        }
        isHovered.current = false;
        setPreviewedSectionId(null);
      },
      [setPreviewedSectionId],
    );

    // touch screens have no hover: tapping a result previews it
    const onClick = useCallback(
      (e: React.MouseEvent) => {
        // its buttons do their own thing, e.g. add stops previewing it
        if ((e.target as Element).closest("button")) {
          return;
        }
        setPreviewedSectionId(section.id);
      },
      [setPreviewedSectionId, section.id],
    );

    // scrolled away or the results changed while hovered: no pointer leave
    useEffect(
      () => () => {
        if (isHovered.current) {
          setPreviewedSectionId(null);
        }
      },
      [setPreviewedSectionId],
    );

    return (
      // data-section-id: a tap inside keeps its preview, see SearchResult
      <div className={cn(index !== 0 && "pt-2")} data-section-id={section.id}>
        <SectionCard
          section={section}
          footer={
            <SectionCardFooter section={section} resultPosition={index + 1} />
          }
          onPointerEnter={onPointerEnter}
          onPointerLeave={onPointerLeave}
          onClick={onClick}
        />
      </div>
    );
  },
);

const EmptyPlaceholder = () => <NoResult />;

type ResultProps = {
  sectionIds: string[];
};
const Result = memo(
  ({ sectionIds }: ResultProps) => {
    // the store's sections: a card whose section is still a result keeps the
    // same object, so it does not render again
    const { sectionsById } = useSectionStore();
    const sections = useMemo(
      () =>
        sectionIds
          .map((id) => sectionsById.get(id))
          .filter((section) => section !== undefined),
      [sectionIds, sectionsById],
    );

    const savedSections = useSearch({
      from: "/editor/search",
      select: (search) => search.sections,
    });
    const schedule = useMemo(
      () => ({
        savedSections,
        scheduleSections: savedSections
          .map((s) => sectionsById.get(s.sectionId))
          .filter((section) => section !== undefined),
      }),
      [savedSections, sectionsById],
    );

    const components = useMemo(
      () => ({
        EmptyPlaceholder,
      }),
      [],
    );

    return (
      <ScheduleInSearchContext value={schedule}>
        <div className="flex-1 overflow-hidden">
          <Virtuoso
            components={components}
            style={{ overflowX: "hidden", width: "100%" }}
            data={sections}
            computeItemKey={(_, section) => section.id}
            overscan={200}
            itemContent={(index, section) => (
              <MemoizedSectionCard section={section} index={index} />
            )}
          />
        </div>
      </ScheduleInSearchContext>
    );
  },
  (prevProps, newProps) =>
    prevProps.sectionIds.length === newProps.sectionIds.length &&
    newProps.sectionIds.every(
      (id, index) => prevProps.sectionIds[index] === id,
    ),
);

const SectionCardFooter = memo(
  (props: { section: Section; resultPosition: number }) => {
    const { section, resultPosition } = props;

    const { addSection, canAddSection, isSectionIncluded, removeSection } =
      useSectionInSearchHelper(section, { resultPosition });

    const navigate = useNavigate({ from: "/editor/search" });
    // read when clicked instead of subscribing every result to the search
    // params, which change on every keystroke with live search
    const router = useRouter();

    // a button, not a Link: a Link re-renders and rebuilds its href on every
    // navigation, i.e. on every keystroke with live search
    const togglePreview = useCallback(() => {
      const enabled = router.state.location.search.preview === undefined;
      capture("section_preview_toggled", { enabled });
      // on: previews this section right away, touch screens have no hover.
      // Off: nothing stays to show when it is turned on again
      usePreviewStore
        .getState()
        .setPreviewedSectionId(enabled ? section.id : null);
      navigate({
        to: ".",
        search: (prev) => ({
          ...prev,
          // only on or off, the previewed section is in usePreviewStore
          preview: enabled ? true : undefined,
        }),
        // stay where the result is, on phones the page scrolls
        resetScroll: false,
      });
    }, [router, navigate, section.id]);

    return (
      <div className="flex w-full justify-end">
        <Button variant="basic" title="toggle preview" onClick={togglePreview}>
          <Eye className="h-5" />
        </Button>
        {canAddSection ? (
          <Button variant="basic" onClick={addSection} title="add">
            <Plus className="h-5" />
          </Button>
        ) : isSectionIncluded ? (
          <Button variant="basic" onClick={removeSection} title="remove">
            <Minus className="h-5" />
          </Button>
        ) : null}
      </div>
    );
  },
);
