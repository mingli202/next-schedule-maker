import { v } from "convex/values";
import { internalMutation, mutation, MutationCtx } from "../_generated/server";
import { getUserIdFromFirebaseId } from "../user/helpers";
import { internal } from "../_generated/api";
import { Id } from "../_generated/dataModel";
import { DAY } from "../util";

/**
 * makes a new upload, or returns the existing upload with the same hash
 * (a concurrent request may have inserted it after the action checked)
 * */
export const newUpload = internalMutation({
  args: {
    semester: v.string(),
    storageId: v.id("_storage"),
    hash: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ uploadId: Id<"uploads">; created: boolean }> => {
    const existing = await ctx.db
      .query("uploads")
      .withIndex("by_hash", (q) => q.eq("hash", args.hash))
      .first();

    if (existing) {
      return { uploadId: existing._id, created: false };
    }

    const uploadId = await ctx.db.insert("uploads", {
      storageId: args.storageId,
      hash: args.hash,
      semester: args.semester,
    });

    return { uploadId, created: true };
  },
});

/**
 * make a new user upload, returning the existing one if the user already has
 * this upload
 * */
export const newUserUpload = internalMutation({
  args: {
    uploadId: v.id("uploads"),
    displayName: v.string(),
  },
  handler: async (ctx, args): Promise<Id<"userUploads">> => {
    const { user } = await getUserIdFromFirebaseId(ctx);
    if (!user) {
      throw new Error("user not found");
    }

    await claimUpload(ctx, args.uploadId);

    const existing = await ctx.db
      .query("userUploads")
      .withIndex("by_userId", (q) => q.eq("userId", user._id))
      .filter((q) => q.eq(q.field("uploadId"), args.uploadId))
      .first();

    if (existing) {
      return existing._id;
    }

    return ctx.db.insert("userUploads", {
      userId: user._id,
      uploadId: args.uploadId,
      displayName: args.displayName,
    });
  },
});

/**
 * a new official upload, null if the upload is already the latest official one
 */
export const newOfficialUpload = internalMutation({
  args: {
    uploadId: v.id("uploads"),
    comments: v.array(v.string()),
    displayName: v.string(),
  },
  handler: async (ctx, args): Promise<Id<"officialUploads"> | null> => {
    const latest = await ctx.db.query("officialUploads").order("desc").first();
    if (latest?.uploadId === args.uploadId) {
      return null;
    }

    await claimUpload(ctx, args.uploadId);

    return ctx.db.insert("officialUploads", {
      uploadId: args.uploadId,
      comments: args.comments,
      displayName: args.displayName,
    });
  },
});

/**
 * Cancels the pending deletion of the given upload, since a new reference to
 * it is about to be created
 */
async function claimUpload(ctx: MutationCtx, uploadId: Id<"uploads">) {
  const upload = await ctx.db.get("uploads", uploadId);
  if (!upload) {
    throw new Error("upload not found");
  }

  if (upload.deleteScheduleId) {
    await ctx.scheduler.cancel(upload.deleteScheduleId);
    await ctx.db.patch("uploads", uploadId, { deleteScheduleId: undefined });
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
