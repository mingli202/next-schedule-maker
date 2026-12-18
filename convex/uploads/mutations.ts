import { v } from "convex/values";
import { internalMutation, mutation, MutationCtx } from "../_generated/server";
import { getUserIdFromFirebaseId } from "../user/helpers";
import { internal } from "../_generated/api";
import { Doc, Id } from "../_generated/dataModel";
import { DAY, MINUTE } from "../util";
import { OLD_SCHEDULES_TTL } from "../schedules/mutations";
import { posthog } from "../posthog";

/**
 * Bump whenever the pdf parsing backend changes, so pdfs uploaded before the
 * change get parsed again instead of reusing their old sections
 */
export const PARSER_VERSION = 1;

/**
 * The most uploads a regular user can keep at once
 */
export const MAX_UPLOADS_PER_USER = 20;

/**
 * How long the sections replaced by a refresh are kept, so clients that
 * already got their url can still download them
 */
export const REPLACED_SECTIONS_TTL = 10 * MINUTE;

export type AddUploadReferenceResult =
  | { type: "user"; userUploadId: Id<"userUploads"> }
  | { type: "official"; officialUploadId: Id<"officialUploads"> }
  /** this pdf is already the latest official upload */
  | { type: "alreadyOfficial" }
  /** the user has too many uploads */
  | { type: "quotaExceeded" }
  /** no upload with this hash, call again with `newUpload` after parsing */
  | { type: "missing" };

/**
 * Finds (or creates from `newUpload`) the upload with the given hash and adds
 * a user or official reference to it, all in one transaction so the upload
 * can't be deleted in between.
 *
 * With `refresh`, an already stored upload gets the sections of `newUpload`
 * (e.g. with freshly scraped ratings) instead of keeping its own, and
 * re-uploading the latest official pdf refreshes it instead of being rejected.
 *
 * `usedNewUpload` is false when `newUpload` was given but not used (the pdf
 * was already uploaded, possibly by a concurrent request, and not refreshed):
 * the caller must delete its storage.
 */
export const addUploadReference = internalMutation({
  args: {
    hash: v.string(),
    displayName: v.string(),
    official: v.optional(v.object({ comments: v.array(v.string()) })),
    newUpload: v.optional(
      v.object({ storageId: v.id("_storage"), semester: v.string() }),
    ),
    refresh: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ result: AddUploadReferenceResult; usedNewUpload: boolean }> => {
    const done = (result: AddUploadReferenceResult, usedNewUpload = false) => ({
      result,
      usedNewUpload,
    });

    /** replaces the stored upload's sections when refreshing */
    const refreshed = async (upload: Doc<"uploads">) => {
      if (!args.refresh || !args.newUpload) {
        return false;
      }
      await replaceSections(ctx, upload, args.newUpload.storageId);
      return true;
    };

    let upload = await ctx.db
      .query("uploads")
      .withIndex("by_hash_parserVersion", (q) =>
        q.eq("hash", args.hash).eq("parserVersion", PARSER_VERSION),
      )
      .first();

    let userId: Id<"users"> | undefined;
    let latestOfficial: Doc<"officialUploads"> | null = null;
    if (args.official) {
      latestOfficial = await ctx.db
        .query("officialUploads")
        .order("desc")
        .first();
      if (upload && latestOfficial?.uploadId === upload._id) {
        return (await refreshed(upload))
          ? done(
              { type: "official", officialUploadId: latestOfficial._id },
              true,
            )
          : done({ type: "alreadyOfficial" });
      }
    } else {
      const { user } = await getUserIdFromFirebaseId(ctx);
      if (!user) {
        throw new Error("user not found");
      }
      userId = user._id;

      const userUploads = await ctx.db
        .query("userUploads")
        .withIndex("by_userId", (q) => q.eq("userId", user._id))
        .collect();

      const existing = upload
        ? userUploads.find((u) => u.uploadId === upload?._id)
        : undefined;
      if (upload && existing) {
        return done(
          { type: "user", userUploadId: existing._id },
          await refreshed(upload),
        );
      }
      if (userUploads.length >= MAX_UPLOADS_PER_USER) {
        return done({ type: "quotaExceeded" });
      }
    }

    let usedNewUpload = false;
    if (!upload) {
      if (!args.newUpload) {
        return done({ type: "missing" });
      }
      const uploadId = await ctx.db.insert("uploads", {
        storageId: args.newUpload.storageId,
        hash: args.hash,
        parserVersion: PARSER_VERSION,
        semester: args.newUpload.semester,
      });
      upload = (await ctx.db.get("uploads", uploadId))!;
      usedNewUpload = true;
    } else {
      usedNewUpload = await refreshed(upload);
    }

    await claimUpload(ctx, upload);

    if (args.official) {
      const officialUploadId = await ctx.db.insert("officialUploads", {
        uploadId: upload._id,
        comments: args.official.comments,
        displayName: args.displayName,
      });
      await scheduleOldSchedulesDeletionIfNewSemester(
        ctx,
        latestOfficial,
        upload,
        officialUploadId,
      );
      return done({ type: "official", officialUploadId }, usedNewUpload);
    }

    const userUploadId = await ctx.db.insert("userUploads", {
      userId: userId!,
      uploadId: upload._id,
      displayName: args.displayName,
    });
    return done({ type: "user", userUploadId }, usedNewUpload);
  },
});

/**
 * Schedules the deletion of the schedules of older semesters when the new
 * official upload starts a new semester
 */
async function scheduleOldSchedulesDeletionIfNewSemester(
  ctx: MutationCtx,
  previousOfficial: Doc<"officialUploads"> | null,
  newOfficialUpload: Doc<"uploads">,
  newOfficialUploadId: Id<"officialUploads">,
) {
  const previousUpload =
    previousOfficial &&
    (await ctx.db.get("uploads", previousOfficial.uploadId));
  if (previousUpload?.semester === newOfficialUpload.semester) {
    return;
  }
  // skipped if another semester is official by then, so reverting a mistaken
  // upload within the delay spares the schedules of the reverted semester
  await ctx.scheduler.runAfter(
    OLD_SCHEDULES_TTL,
    internal.schedules.mutations.deleteOldSchedules,
    { startedBy: newOfficialUploadId },
  );
}

/**
 * Points the upload at the given sections, deleting its previous ones after
 * {@link REPLACED_SECTIONS_TTL}
 */
async function replaceSections(
  ctx: MutationCtx,
  upload: Doc<"uploads">,
  storageId: Id<"_storage">,
) {
  await ctx.db.patch("uploads", upload._id, { storageId });
  // clients holding the previous file keep downloading it until it is deleted
  await ctx.db.insert("replacedSections", { storageId: upload.storageId });
  await ctx.scheduler.runAfter(
    REPLACED_SECTIONS_TTL,
    internal.uploads.mutations.deleteStorage,
    { storageId: upload.storageId },
  );
}

/**
 * Deletes the given file, e.g. sections replaced by a refresh
 */
export const deleteStorage = internalMutation({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, { storageId }) => {
    const replaced = await ctx.db
      .query("replacedSections")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .collect();
    await Promise.all([
      ...replaced.map((r) => ctx.db.delete("replacedSections", r._id)),
      ctx.storage.delete(storageId),
    ]);
  },
});

/**
 * Cancels the pending deletion of the given upload, since a new reference to
 * it is about to be created
 */
async function claimUpload(ctx: MutationCtx, upload: Doc<"uploads">) {
  if (upload.deleteScheduleId) {
    await ctx.scheduler.cancel(upload.deleteScheduleId);
    await ctx.db.patch("uploads", upload._id, { deleteScheduleId: undefined });
  }
}

/**
 * Delete the user upload with the given userUploadId
 * SIDE EFFECT: schedule a deletion of the upload after 24h,
 *              will get canceled if the upload gets referenced again
 */
export const deleteUserUpload = mutation({
  args: {
    userUploadId: v.id("userUploads"),
  },
  handler: async (ctx, args) => {
    const { user, firebaseId } = await getUserIdFromFirebaseId(ctx);
    if (!user) {
      throw new Error("user not found");
    }

    const userUpload = await ctx.db.get("userUploads", args.userUploadId);

    if (!userUpload || userUpload.userId !== user._id) {
      return;
    }

    await Promise.all([
      ctx.db.delete("userUploads", userUpload._id),
      scheduleDeleteUpload(ctx, userUpload.uploadId),
    ]);

    await posthog.capture(ctx, {
      distinctId: firebaseId,
      event: "user_upload_deleted",
    });
  },
});

/**
 * Schedules a deletion of the upload in the future
 */
async function scheduleDeleteUpload(ctx: MutationCtx, uploadId: Id<"uploads">) {
  const upload = await ctx.db.get("uploads", uploadId);

  if (!upload || upload.deleteScheduleId) {
    return;
  }

  const deleteScheduleId = await ctx.scheduler.runAfter(
    DAY,
    internal.uploads.mutations.deleteUpload,
    { uploadId },
  );

  await ctx.db.patch("uploads", uploadId, {
    deleteScheduleId,
  });
}

/**
 * Delete the upload of the given uploadId if nothing references it anymore
 */
export const deleteUpload = internalMutation({
  args: {
    uploadId: v.id("uploads"),
  },
  handler: async (ctx, args) => {
    const upload = await ctx.db.get("uploads", args.uploadId);
    if (!upload) {
      return;
    }

    const [aUserUpload, anOfficialUpload] = await Promise.all([
      ctx.db
        .query("userUploads")
        .withIndex("by_uploadId", (q) => q.eq("uploadId", upload._id))
        .first(),
      ctx.db
        .query("officialUploads")
        .withIndex("by_uploadId", (q) => q.eq("uploadId", upload._id))
        .first(),
    ]);

    if (aUserUpload || anOfficialUpload) {
      await ctx.db.patch("uploads", upload._id, {
        deleteScheduleId: undefined,
      });
      return;
    }

    await Promise.all([
      ctx.db.delete("uploads", upload._id),
      ctx.storage.delete(upload.storageId),
    ]);
  },
});
