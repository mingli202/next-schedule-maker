import { create } from "zustand";

/**
 * The search result under the mouse, previewed on the schedule when the
 * preview is on (previewSectionId in the URL). Hovering changes it many times a
 * second, in the URL each change would be a navigation and a history entry
 * */
export const usePreviewStore = create<{
  hoveredSectionId: string | null;
  setHoveredSectionId: (sectionId: string | null) => void;
}>()((set) => ({
  hoveredSectionId: null,
  setHoveredSectionId: (hoveredSectionId) => set({ hoveredSectionId }),
}));
