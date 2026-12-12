import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { LoaderCircle, X } from "lucide-react";
import { type MouseEvent, type ReactNode, useMemo, useRef } from "react";
import SectionCard from "src/components/SectionCard";
import { getSectionsDiff } from "src/lib/sectionsDiff";
import type { SectionsSource } from "src/lib/store/data-source";
import { sectionStoreQueryOptions } from "src/lib/store/section";
import Button, { ButtonVariant } from "../Button";
import { ChangedSectionPreviewCard } from "./ChangedSectionPreviewCard";
import { SavedSchedulesDiff } from "./SavedSchedulesDiff";
import { SectionButton } from "./SectionButton";

type SectionsDiffPopupProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  comments?: string[];
  /** undefined = still loading, null = nothing to compare */
  from: SectionsSource | null | undefined;
  to: SectionsSource;
  footer?: ReactNode;
};

/**
 * Popup listing the sections added, removed and changed between two sources
 * */
export function SectionsDiffPopup({
  open,
  onClose,
  title,
  subtitle,
  comments,
  from,
  to,
  footer,
}: SectionsDiffPopupProps) {
  const fromQuery = useQuery({
    ...sectionStoreQueryOptions(from ?? null),
    enabled: open && !!from,
  });
  const toQuery = useQuery({
    ...sectionStoreQueryOptions(to),
    enabled: open,
  });

  const isSameSemester = !!from && from.semester === to.semester;
  const fromData = fromQuery.data;
  const toData = toQuery.data;
  const diff = useMemo(
    () =>
      isSameSemester && fromData && toData
        ? getSectionsDiff(fromData.sectionsById, toData.sectionsById)
        : undefined,
    [isSameSemester, fromData, toData],
  );

  const popupRef = useRef<HTMLDivElement>(null);
  function handleClick(e: MouseEvent) {
    if (!popupRef.current) return;
    if (!(e.target instanceof Node)) return;
    if (popupRef.current.contains(e.target)) return;

    onClose();
  }

  let body: ReactNode;
  if (from === null) {
    body = <p>Nothing to compare against.</p>;
  } else if (from && !isSameSemester) {
    body = (
      <p>
        {from.displayName} is for {from.semester} and {to.displayName} is for{" "}
        {to.semester}; nothing to compare.
      </p>
    );
  } else if (fromQuery.isError || toQuery.isError) {
    body = <p className="text-destructive">Failed to load sections.</p>;
  } else if (!diff || !toData) {
    body = (
      <p className="flex items-center gap-2">
        <LoaderCircle className="h-4 w-4 animate-spin" />
        Loading changes…
      </p>
    );
  } else {
    const sectionsById = toData.sectionsById;
    body = (
      <>
        <div className="flex shrink-0 flex-col gap-2">
          <p>Sections added ({diff.sectionsAdded.length})</p>
          {diff.sectionsAdded.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {diff.sectionsAdded.map((s) => {
                const section = sectionsById.get(s);
                if (!section) {
                  return null;
                }
                return (
                  <SectionButton
                    key={s}
                    sectionId={section.id}
                    content={<SectionCard section={section} />}
                  />
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-col gap-2">
          <p>Sections removed ({diff.sectionsRemoved.length})</p>
          {diff.sectionsRemoved.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {diff.sectionsRemoved.map((s) => (
                <SectionButton
                  key={s.id}
                  sectionId={s.id}
                  content={<SectionCard section={s} />}
                />
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-col gap-2">
          <p>Sections changed ({diff.previousSectionsChanged.length})</p>
          {diff.previousSectionsChanged.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {diff.previousSectionsChanged.map((s) => {
                const newSection = sectionsById.get(s.id);

                return (
                  <SectionButton
                    key={s.id}
                    sectionId={s.id}
                    content={
                      newSection ? (
                        <ChangedSectionPreviewCard
                          oldSection={s}
                          newSection={newSection}
                        />
                      ) : (
                        <SectionCard section={s} />
                      )
                    }
                  />
                );
              })}
            </div>
          ) : null}
        </div>

        <p className="shrink-0 pt-1">(hover on section to see detail)</p>
      </>
    );
  }

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="bg-background/50 fixed top-0 left-0 z-40 flex h-screen w-screen items-start justify-center overflow-x-hidden overflow-y-auto py-4 backdrop-blur-md backdrop-filter md:items-center md:overflow-hidden md:py-0"
          initial={{
            opacity: 0,
          }}
          animate={{
            opacity: 1,
          }}
          exit={{
            opacity: 0,
          }}
          onClick={handleClick}
        >
          <div
            className="flex w-9/10 gap-2 max-md:flex-col md:h-9/10"
            ref={popupRef}
          >
            <div className="bg-background ring-secondary flex flex-col gap-4 overflow-x-hidden rounded-md p-10 ring-2 max-md:max-h-[65vh] max-md:overflow-y-auto md:basis-3/5 md:gap-6 md:p-14">
              <div className="flex shrink-0 flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <h1 className="text-xl">{title}</h1>
                  <Button variant={ButtonVariant.Basic} onClick={onClose}>
                    <X />
                  </Button>
                </div>
                {subtitle && <p className="truncate">{subtitle}</p>}
              </div>

              {comments && comments.length > 0 && (
                <ul className="flex shrink-0 list-inside list-disc flex-col gap-2">
                  {comments.map((comment, i) => (
                    <li key={`${comment}-${i.toString()}`}>{comment}</li>
                  ))}
                </ul>
              )}

              {body}

              {footer}
            </div>

            {diff && toData && (
              <SavedSchedulesDiff
                sectionsRemoved={diff.sectionsRemoved}
                previousSectionsChanged={diff.previousSectionsChanged}
                newSectionsById={toData.sectionsById}
              />
            )}
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
