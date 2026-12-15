import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation, mutation } from "../_generated/server";
import { posthog } from "../posthog";
import { currentSemester, officialSemesterHistory } from "../uploads/queries";
import { getUserIdFromFirebaseId } from "../user/helpers";
import { DAY, withoutUndefined } from "../util";
import { isOlderSemester, semesterOfSchedule } from "./semester";

/**
 * How long schedules of older semesters are kept once an official upload
 * starts a new semester. They are hidden right away, the delay leaves time to
 * revert an official upload made by mistake
 */
export const OLD_SCHEDULES_TTL = 7 * DAY;

/**
 * How many schedules {@link deleteOldSchedules} goes through per transaction
 */
export const OLD_SCHEDULES_BATCH_SIZE = 200;

export const createSchedule = mutation({
  args: {
    name: v.string(),
    source: v.string(),
    /** optional for clients loaded before schedules stored their semester */
    semester: v.optional(v.string()),
    sections: v.array(
      v.object({
        sectionId: v.string(),
        colorIndex: v.number(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const { user, firebaseId } = await getUserIdFromFirebaseId(ctx);

    if (!user) return;

    const scheduleId = await ctx.db.insert("schedules", {
      userId: user._id,
      ...args,
    });

    await posthog.capture(ctx, {
      distinctId: firebaseId,
      event: "schedule_created",
      properties: {
        section_count: args.sections.length,
        semester: args.semester,
      },
    });

    return scheduleId;
  },
});

export const updateSchedule = mutation({
  args: {
    scheduleId: v.id("schedules"),
    name: v.optional(v.string()),
    source: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await getUserIdFromFirebaseId(ctx);

    if (!user) return;

    const { scheduleId, ...update } = args;

    const schedule = await ctx.db.get("schedules", scheduleId);

    if (!schedule || schedule.userId !== user._id) return;

    return ctx.db.patch(scheduleId, withoutUndefined(update));
  },
});

export const deleteSchedule = mutation({
  args: {
    scheduleId: v.id("schedules"),
  },
  handler: async (ctx, args) => {
    const { user, firebaseId } = await getUserIdFromFirebaseId(ctx);

    if (!user) return;

    const { scheduleId } = args;

    const schedule = await ctx.db.get("schedules", scheduleId);

    if (!schedule || schedule.userId !== user._id) return;

    await ctx.db.delete("schedules", scheduleId);

    await posthog.capture(ctx, {
      distinctId: firebaseId,
      event: "schedule_deleted",
      properties: {
        section_count: schedule.sections.length,
        semester: schedule.semester,
        schedule_age_days: Math.floor(
          (Date.now() - schedule._creationTime) / DAY,
        ),
      },
    });
  },
});

/**
 * Deletes the schedules for semesters older than the one of the latest
 * official upload, a batch at a time. Run it from the CLI to clear them right
 * away: `bunx convex run schedules/mutations:deleteOldSchedules`
 *
 * Schedules for newer semesters (e.g. made with a personal upload of the next
 * semester) and ones whose semester can't be ordered are kept.
 */
export const deleteOldSchedules = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    /**
     * the official upload that started the new semester this deletion was
     * scheduled for. When set, nothing is deleted unless it still started the
     * current semester: a newer transition scheduled its own deletion, which
     * keeps the full delay to revert it
     */
    startedBy: v.optional(v.id("officialUploads")),
  },
  handler: async (ctx, { cursor, startedBy }) => {
    const current = await currentSemester(ctx);
    // without an official upload there is no current semester to keep
    if (!current) {
      return;
    }
    if (startedBy !== undefined && startedBy !== current.startedBy) {
      return;
    }

    const history = await officialSemesterHistory(ctx);
    const { page, isDone, continueCursor } = await ctx.db
      .query("schedules")
      .paginate({ cursor: cursor ?? null, numItems: OLD_SCHEDULES_BATCH_SIZE });

    await Promise.all(
      page
        .filter((schedule) => {
          const semester = semesterOfSchedule(
            { ...schedule, creationTime: schedule._creationTime },
            history,
          );
          return (
            semester === undefined ||
            isOlderSemester(semester, current.semester)
          );
        })
        .map((schedule) => ctx.db.delete("schedules", schedule._id)),
    );

    if (!isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.schedules.mutations.deleteOldSchedules,
        { cursor: continueCursor, startedBy },
      );
    }
  },
});
