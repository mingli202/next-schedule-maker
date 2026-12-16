import type { QueryRule } from "src/lib/schedule/filterDown";
import type { RecordValues, SectionStore } from ".";
import type { Code, GeneratedSchedules } from "./autobuild";
import type { SavedSection, SearchSectionParams } from "./schedule";

export const WorkerMessageType = {
  init: "init",
  miniGenerate: "mini-generate",
  search: "search",
  generate: "generate",
} as const;

export type WorkerMessageType = RecordValues<typeof WorkerMessageType>;

export type WorkerMessage =
  | {
      type: "init";
      sectionStore: SectionStore;
    }
  | {
      type: "mini-generate";
      index: number;
    }
  | {
      type: "search";
      /** echoed back in the response to match it to its request */
      requestId: number;
      search: SearchSectionParams & { sections: SavedSection[] | undefined };
    }
  | {
      type: "generate";
      codes: Code[];
      currentSections: SavedSection[];
      useCurrent: boolean;
      dayOff: string[];
      time: [string, string];
    };

export type WorkerResponse =
  | {
      type: "mini-generate";
      schedule: SavedSection[];
      index: number;
    }
  | {
      type: "search";
      requestId: number;
      /**
       * the ids of the matching sections, the main thread has the sections:
       * cloning them back costs more than the search itself
       */
      sectionIds: string[];
      /** the rule each keyword of the general query matched */
      queryRules: QueryRule[];
    }
  | {
      type: "generate";
      /** its buffer is transferred, not copied */
      schedules: GeneratedSchedules;
    };

export type WorkerResponseOf<T extends WorkerResponse["type"]> = Extract<
  WorkerResponse,
  { type: T }
>;
