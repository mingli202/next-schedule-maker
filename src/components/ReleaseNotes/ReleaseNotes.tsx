import { api } from "convex/_generated/api";
import { useQuery } from "convex/react";
import { ChevronDown, ChevronUp, Sparkles } from "lucide-react";
import { useState } from "react";
import { useReleaseNotes } from "src/hooks";
import { officialToSource } from "src/lib/store/data-source";
import { useLatestOfficialSource } from "src/lib/store/section";
import { versionHistory } from "src/lib/version-history";
import Button, { ButtonVariant } from "../Button";
import { LittleButton } from "../LittleButton";
import { SectionsDiffPopup } from "./SectionsDiffPopup";

/**
 * Release notes comparing the previous official upload with the latest one
 * */
export function ReleaseNotes() {
  const latest = useLatestOfficialSource();
  const { shouldOpen, open, close } = useReleaseNotes(latest?.id);
  const previous = useQuery(
    api.uploads.queries.getPreviousOfficialUploadData,
    shouldOpen ? {} : "skip",
  );

  if (!latest) {
    return null;
  }

  return (
    <>
      <LittleButton onClick={open}>
        <Sparkles className="h-3 w-3" />
        <span className="hidden md:block">Release notes</span>
      </LittleButton>
      <SectionsDiffPopup
        open={shouldOpen}
        onClose={close}
        title={`What's new in ${latest.semester}`}
        subtitle={`${latest.displayName} update`}
        comments={latest.comments}
        from={
          previous === undefined
            ? undefined
            : previous && officialToSource(previous)
        }
        to={latest}
        footer={<LegacyVersions />}
      />
    </>
  );
}

function LegacyVersions() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex w-full shrink-0 flex-col gap-2">
      <Button
        variant={ButtonVariant.Basic}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center"
      >
        {open ? (
          <>
            <ChevronUp />
            hide
          </>
        ) : (
          <>
            <ChevronDown />
            view
          </>
        )}{" "}
        legacy versions
      </Button>
      {open &&
        versionHistory.map(([version, details]) => (
          <ul
            className="bg-secondary/50 shrink-0 list-outside list-disc rounded-sm p-2 [&>li]:ml-6"
            key={version}
          >
            <p>{version}</p>
            {details.map((detail, i) => (
              <li key={i.toString() + detail}>{detail}</li>
            ))}
          </ul>
        ))}
    </div>
  );
}
