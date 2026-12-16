import { create } from "zustand";

/**
 * The search result previewed on the schedule when the preview is on
 * (previewSectionId in the URL, which only says whether it is on): the one
 * under the mouse, else the last one tapped or whose eye button was clicked.
 * Hovering changes it many times a second, in the URL each change would be a
 * navigation and a history entry
 * */
export const usePreviewStore = create<{
  previewedSectionId: string | null;
  setPreviewedSectionId: (sectionId: string | null) => void;
}>()((set) => ({
  previewedSectionId: null,
  setPreviewedSectionId: (previewedSectionId) => set({ previewedSectionId }),
}));
