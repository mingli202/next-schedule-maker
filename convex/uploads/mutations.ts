import { v } from "convex/values";
import { internalMutation, mutation, MutationCtx } from "../_generated/server";
import { getUserIdFromFirebaseId } from "../user/helpers";
import { internal } from "../_generated/api";
import { Doc, Id } from "../_generated/dataModel";
import { DAY } from "../util";

/**
 * Bump whenever the pdf parsing backend changes, so pdfs uploaded before the
 * change get parsed again instead of reusing their old sections
 */
export const PARSER_VERSION = 1;

/**
 * The most uploads a regular user can keep at once
 */
export const MAX_UPLOADS_PER_USER = 20;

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
 * `createdUpload` is false when `newUpload` was given but not used (the pdf
 * was already uploaded, possibly by a concurrent request): the caller must
 * delete its storage.
 */
export const addUploadReference = internalMutation({
  args: {
    hash: v.string(),
    displayName: v.string(),
    official: v.optional(v.object({ comments: v.array(v.string()) })),
    newUpload: v.optional(
      v.object({ storageId: v.id("_storage"), semester: v.string() }),
    ),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ result: AddUploadReferenceResult; createdUpload: boolean }> => {
    const done = (result: AddUploadReferenceResult, createdUpload = false) => ({
      result,
      createdUpload,
    });

    let upload = await ctx.db
      .query("uploads")
      .withIndex("by_hash_parserVersion", (q) =>
        q.eq("hash", args.hash).eq("parserVersion", PARSER_VERSION),
      )
      .first();

    let userId: Id<"users"> | undefined;
    if (args.official) {
      const latest = await ctx.db
        .query("officialUploads")
        .order("desc")
        .first();
      if (upload && latest?.uploadId === upload._id) {
        return done({ type: "alreadyOfficial" });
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
      if (existing) {
        return done({ type: "user", userUploadId: existing._id });
      }
      if (userUploads.length >= MAX_UPLOADS_PER_USER) {
        return done({ type: "quotaExceeded" });
      }
    }

    let createdUpload = false;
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
      createdUpload = true;
    }

    await claimUpload(ctx, upload);

    if (args.official) {
      const officialUploadId = await ctx.db.insert("officialUploads", {
        uploadId: upload._id,
        comments: args.official.comments,
        displayName: args.displayName,
      });
      return done({ type: "official", officialUploadId }, createdUpload);
    }

    const userUploadId = await ctx.db.insert("userUploads", {
      userId: userId!,
      uploadId: upload._id,
      displayName: args.displayName,
    });
    return done({ type: "user", userUploadId }, createdUpload);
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
    const { user } = await getUserIdFromFirebaseId(ctx);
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
