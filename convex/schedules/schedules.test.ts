/// <reference types="vite/client" />
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { DAY } from "../util";
import { OLD_SCHEDULES_BATCH_SIZE, OLD_SCHEDULES_TTL } from "./mutations";
import { SEMESTER_STORED_SINCE, semesterOfSchedule } from "./semester";

type T = TestConvex<typeof schema>;

const FALL = "Fall 2026";
const WINTER = "Winter 2027";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(SEMESTER_STORED_SINCE);
});

afterEach(() => {
  vi.useRealTimers();
});

function setup(): T {
  return convexTest(schema, modules);
}

async function seedUser(t: T) {
  return t.run((ctx) =>
    ctx.db.insert("users", {
      firebaseId: "user",
      collectionPolicy: "on",
      schedulesVersion: 0,
    }),
  );
}

/** an official upload of the given semester, made now */
async function officialUpload(t: T, semester: string) {
  const storageId = await t.run((ctx) =>
    ctx.storage.store(new Blob(["{}"], { type: "application/json" })),
  );
  return t.mutation(internal.uploads.mutations.addUploadReference, {
    hash: crypto.randomUUID(),
    displayName: `${semester}.pdf`,
    official: { comments: [] },
    newUpload: { storageId, semester },
  });
}

/** a schedule saved now, without a semester when undefined (legacy) */
async function schedule(t: T, userId: Id<"users">, semester?: string) {
  return t.run((ctx) =>
    ctx.db.insert("schedules", {
      userId,
      name: semester ?? "legacy",
      source: "official",
      semester,
      sections: [],
    }),
  );
}

async function remainingSchedules(t: T) {
  return (await t.run((ctx) => ctx.db.query("schedules").collect())).map(
    (s) => s._id,
  );
}

describe("semesterOfSchedule", () => {
  const since = SEMESTER_STORED_SINCE + DAY;
  const current = { semester: WINTER, since };

  test("uses the stored semester", () => {
    expect(
      semesterOfSchedule({ semester: FALL, creationTime: 0 }, current),
    ).toBe(FALL);
  });

  test("legacy schedules saved since the current semester are for it", () => {
    expect(semesterOfSchedule({ creationTime: since }, current)).toBe(WINTER);
  });

  test("legacy schedules saved before the current semester are unknown", () => {
    expect(
      semesterOfSchedule({ creationTime: since - 1 }, current),
    ).toBeUndefined();
    expect(semesterOfSchedule({ creationTime: since }, null)).toBeUndefined();
  });

  test("legacy schedules saved before semesters were stored are unknown", () => {
    const old = { semester: WINTER, since: 0 };
    expect(
      semesterOfSchedule({ creationTime: SEMESTER_STORED_SINCE - 1 }, old),
    ).toBeUndefined();
    expect(
      semesterOfSchedule({ creationTime: SEMESTER_STORED_SINCE }, old),
    ).toBe(WINTER);
  });
});

describe("getCurrentSemester", () => {
  test("is null without official uploads", async () => {
    const t = setup();
    expect(await t.query(api.uploads.queries.getCurrentSemester)).toBeNull();
  });

  test("starts at the first official upload of the latest semester", async () => {
    const t = setup();
    await officialUpload(t, FALL);
    vi.advanceTimersByTime(DAY);
    const winterStart = Date.now();
    await officialUpload(t, WINTER);
    vi.advanceTimersByTime(DAY);
    // an updated pdf of the same semester doesn't restart it
    await officialUpload(t, WINTER);

    const current = await t.query(api.uploads.queries.getCurrentSemester);
    expect(current?.semester).toBe(WINTER);
    expect(current?.since).toBeGreaterThanOrEqual(winterStart);
    expect(current?.since).toBeLessThan(winterStart + DAY);
  });
});

describe("deleteOldSchedules", () => {
  test("deletes the schedules of older semesters only", async () => {
    const t = setup();
    const userId = await seedUser(t);
    await officialUpload(t, FALL);
    const fall = await schedule(t, userId, FALL);
    const legacyFall = await schedule(t, userId);

    vi.advanceTimersByTime(DAY);
    await officialUpload(t, WINTER);
    const winter = await schedule(t, userId, WINTER);
    const legacyWinter = await schedule(t, userId);

    await t.mutation(internal.schedules.mutations.deleteOldSchedules, {});

    const remaining = await remainingSchedules(t);
    expect(remaining).toEqual(expect.arrayContaining([winter, legacyWinter]));
    expect(remaining).not.toContain(fall);
    expect(remaining).not.toContain(legacyFall);
  });

  test("goes through every batch", async () => {
    const t = setup();
    const userId = await seedUser(t);
    await officialUpload(t, WINTER);
    for (let i = 0; i < OLD_SCHEDULES_BATCH_SIZE + 5; i++) {
      await schedule(t, userId, FALL);
    }
    const winter = await schedule(t, userId, WINTER);

    await t.mutation(internal.schedules.mutations.deleteOldSchedules, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await remainingSchedules(t)).toEqual([winter]);
  });

  test("deletes legacy schedules saved before semesters were stored", async () => {
    // convex-test keeps creation times increasing, go back before any insert
    vi.setSystemTime(SEMESTER_STORED_SINCE - DAY);
    const t = setup();
    const userId = await seedUser(t);
    await officialUpload(t, WINTER);
    const before = await schedule(t, userId);
    vi.setSystemTime(SEMESTER_STORED_SINCE);
    const after = await schedule(t, userId);

    await t.mutation(internal.schedules.mutations.deleteOldSchedules, {});

    const remaining = await remainingSchedules(t);
    expect(remaining).toEqual([after]);
    expect(remaining).not.toContain(before);
  });

  test("keeps everything without an official upload", async () => {
    const t = setup();
    const userId = await seedUser(t);
    const legacy = await schedule(t, userId);

    await t.mutation(internal.schedules.mutations.deleteOldSchedules, {});

    expect(await remainingSchedules(t)).toEqual([legacy]);
  });
});

describe("official upload of a new semester", () => {
  test("deletes the old schedules after the delay", async () => {
    const t = setup();
    const userId = await seedUser(t);
    await officialUpload(t, FALL);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const fall = await schedule(t, userId, FALL);

    vi.advanceTimersByTime(DAY);
    await officialUpload(t, WINTER);
    const winter = await schedule(t, userId, WINTER);

    vi.advanceTimersByTime(OLD_SCHEDULES_TTL - 1);
    await t.finishInProgressScheduledFunctions();
    expect(await remainingSchedules(t)).toContain(fall);

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await remainingSchedules(t)).toEqual([winter]);
  });

  test("an updated pdf of the same semester schedules no deletion", async () => {
    const t = setup();
    await officialUpload(t, FALL);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    await officialUpload(t, FALL);

    const scheduled = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(
      scheduled.filter(
        (f) =>
          f.name.includes("deleteOldSchedules") && f.state.kind === "pending",
      ),
    ).toEqual([]);
  });
});
