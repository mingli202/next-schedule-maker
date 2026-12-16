import { AnimatePresence, motion } from "framer-motion";
import { Maximize, Minus } from "lucide-react";
import { Fragment, useState } from "react";
import { capture } from "src/lib/analytics";
import type { Section } from "src/types/generated";
import { getColorFromIndex } from "@/lib/colors";
import { cn } from "@/lib/utils";
import Button from "../Button";
import ExpandSection from "./ExpandSection";

type SectionBlockProps = {
  // section to show
  section: Section;
  // section color
  colorIndex: number;
  // can't remove class from current schedule in view
  disableRemove?: boolean;
  // mini view like in auto generate
  disableControls?: boolean;

  // handler for removing the section
  onRemoveSectionClicked?: (sectionId: string) => void;
};

export default function SectionBlock({
  section,
  colorIndex,
  disableRemove,
  disableControls,
  onRemoveSectionClicked,
}: SectionBlockProps) {
  const [expand, setExpand] = useState(false);

  const { textColor, bgColor } = getColorFromIndex(colorIndex);

  // the landing page's moving schedules: no controls nor animations, plain
  // elements are much cheaper to mount, and they mount every second
  if (disableControls) {
    return section.viewData.map((times, index) => {
      const [d, [start, end]] = Object.entries(times)[0];

      return (
        <div
          key={section.code + d + section.section + index.toString()}
          className={cn(
            "relative z-10 box-border overflow-hidden rounded-md border-[3px]",
            "border-solid border-black/20 p-1",
          )}
          style={{
            gridColumn: d,
            gridRowStart: start,
            gridRowEnd: end,
            color: textColor,
            backgroundColor: bgColor,
          }}
        >
          <SectionBlockText section={section} />
        </div>
      );
    });
  }

  return (
    <Fragment key={`${section.code}-${section.section}-fragment`}>
      {section.viewData.map((times, index) => {
        const [d, [start, end]] = Object.entries(times)[0];

        return (
          <motion.div
            key={section.code + d + section.section + index.toString()}
            className={cn(
              "group relative z-10 box-border overflow-hidden rounded-md border-[3px]",
              "border-solid border-black/20 p-1",
            )}
            style={{
              gridColumn: d,
              gridRowStart: start,
              gridRowEnd: end,
              color: textColor,
              backgroundColor: bgColor,
            }}
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ delay: index * 0.05 }}
          >
            <SectionBlockText section={section} />
            {/* shown on hover with CSS instead of a framer-motion hover per block */}
            <div className="absolute bottom-0 left-0 flex w-full justify-between bg-white/10 p-2 opacity-0 backdrop-blur-sm backdrop-filter transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
              {!disableRemove ? (
                <Button
                  variant="basic"
                  className="rounded-none p-0"
                  onClick={() => {
                    if (disableRemove || !onRemoveSectionClicked) return;
                    onRemoveSectionClicked(section.id);
                  }}
                  title="remove"
                >
                  <Minus className="h-4" />
                </Button>
              ) : (
                <div className="basis-full" />
              )}
              <Button
                variant="basic"
                className="shrink-0 rounded-none p-0"
                onClick={() => {
                  capture("section_expanded", { course_code: section.code });
                  setExpand(true);
                }}
                title="expand"
              >
                <Maximize className="h-4" />
              </Button>
            </div>
          </motion.div>
        );
      })}
      <AnimatePresence>
        {expand && (
          <ExpandSection
            section={section}
            bgColor={bgColor}
            textColor={textColor}
            onMinimizeClicked={() => setExpand(false)}
            onRemoveSectionClicked={onRemoveSectionClicked ?? ((_s) => {})}
          />
        )}
      </AnimatePresence>
    </Fragment>
  );
}

function SectionBlockText({ section }: { section: Section }) {
  return (
    <>
      <p className="line-clamp-2 font-bold">{section.title}</p>
      <p className="mt-1 line-clamp-1">{section.code}</p>
      <p>{section.section}</p>
      <p className="mt-1 line-clamp-2">{section.leclabs[0]?.prof}</p>
    </>
  );
}
