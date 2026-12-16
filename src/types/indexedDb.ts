import { SavedSchedule } from "convex/types";
import { IndexedDbKey } from "src/lib/storageKeys";
import { z } from "zod";
import type { RecordValues } from ".";
import type { GeneratedSchedules } from "./autobuild";
import { SavedSection } from "./schedule";

const IndexedDbSchemaValueBase = z.object({
  key: z.string(),
  updatedAt: z.number(),
});

/**
 * {@link GeneratedSchedules}, checked without walking the packed sections:
 * there can be millions. Caches of the older unpacked format fail it
 * */
const GeneratedSchedulesSchema = z
  .object({
    count: z.number(),
    base: z.array(SavedSection),
    colors: z.array(z.number()),
    sectionIds: z.array(z.string()),
    sections: z.union([z.instanceof(Uint16Array), z.instanceof(Uint32Array)]),
  })
  .refine((g) => g.sections.length === g.count * g.colors.length);

export const IndexedDbSchema = {
  [IndexedDbKey.GENERATED_SCHEDULES_CACHE_STORE]: z.object({
    ...IndexedDbSchemaValueBase.shape,
    schedules: GeneratedSchedulesSchema,
  }),
  [IndexedDbKey.SAVED_SCHEDULES_STORE]: z.object({
    ...IndexedDbSchemaValueBase.shape,
    savedSchedules: z.array(SavedSchedule),
  }),
} as const;

export type IndexedDbStoreName = RecordValues<typeof IndexedDbKey>;
export type IndexedDbRecord<T extends IndexedDbStoreName> = z.infer<
  (typeof IndexedDbSchema)[T]
>;

export type IndexedDbRecordWithoutKey<T extends IndexedDbStoreName> = Omit<
  IndexedDbRecord<T>,
  "key" | "updatedAt"
>;
