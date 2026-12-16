import { AnimatePresence } from "framer-motion";
import { useSectionStore } from "src/lib/store/section";
import type { SavedSection } from "@/types/schedule";
import SectionBlock from "./SectionBlock";

type Props = {
  disableRemove?: boolean;
  disableControls?: boolean;
  onRemoveSectionClicked?: (sectionId: string) => void;
  savedSections: SavedSection[];
};

export default function GridView({ savedSections, ...props }: Props) {
  // once for the grid instead of once per block
  const { sectionsById } = useSectionStore();

  const blocks = savedSections.map(({ sectionId, colorIndex }) => {
    const section = sectionsById.get(sectionId);

    return section ? (
      <SectionBlock
        key={sectionId}
        section={section}
        colorIndex={colorIndex}
        {...props}
      />
    ) : null;
  });

  return props.disableControls ? (
    blocks
  ) : (
    // TODO: onRemoveSectionClicked
    <AnimatePresence>{blocks}</AnimatePresence>
  );
}
