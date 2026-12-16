import generate from "src/components/root/editor/autobuild/generate";
import { searchSections } from "src/lib/schedule/filterDown";
import type { SectionStore } from "src/types";
import type { WorkerMessage, WorkerResponse } from "src/types/worker";
import miniGenerate from "@/lib/mini-generate";

let sectionStore: SectionStore | null = null;

/**
 * Handles a message sent to the worker, the response is posted back. Kept apart
 * from the worker entry so benchmarks can run it outside a worker.
 * */
export function messageHandler(
  data: WorkerMessage,
): WorkerResponse | undefined {

  switch (data.type) {
    case "init": {
      sectionStore = data.sectionStore;
      break;
    }
    case "mini-generate": {
      if (!sectionStore) {
        return;
      }

      const sch = miniGenerate(sectionStore.sectionsById);

      return {
        type: data.type,
        schedule: sch,
        index: data.index,
      };
    }
    case "search": {
      if (!sectionStore) {
        return {
          type: data.type,
          requestId: data.requestId,
          sectionIds: [],
          queryRules: [],
        };
      }

      const { sections, queryRules } = searchSections(
        sectionStore,
        data.search,
      );

      return {
        type: data.type,
        requestId: data.requestId,
        sectionIds: sections.map((section) => section.id),
        queryRules,
      };
    }
    case "generate": {
      const schedules = generate(
        data.codes,
        data.currentSections,
        data.useCurrent,
        data.dayOff,
        data.time,
        sectionStore?.sectionsById ?? new Map(),
      );

      return {
        type: data.type,
        schedules,
      };
    }
  }
}
