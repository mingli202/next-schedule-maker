import { v } from "convex/values";
import { internalQuery, query, QueryCtx } from "../_generated/server";
import { getUserIdFromFirebaseId } from "../user/helpers";
import { OfficialUploadData, UploadData, UserUploadData } from "../types";
import { Doc, Id } from "../_generated/dataModel";

/**
 * Gets the metadata for the uploads of the user, newest first
 * */
export const getUserUploads = query({
  handler: async (ctx): Promise<UserUploadData[]> => {
    const { user } = await getUserIdFromFirebaseId(ctx);
    if (!user) return [];
    const userUploads = await ctx.db
      .query("userUploads")
      .withIndex("by_userId", (q) => q.eq("userId", user._id))
      .order("desc")
      .collect();

    return Promise.all(
      userUploads.map(async (u) => {
        return {
          ...(await getUploadData(ctx, u)),
          userUploadId: u._id,
          userUploadTime: u._creationTime,
        } satisfies UserUploadData;
      }),
    );
  },
});

/**
 * the latest official upload data, null if there is none
 */
export const getLatestOfficialUploadData = query({
  handler: async (ctx): Promise<OfficialUploadData | null> => {
    const latest = await ctx.db.query("officialUploads").order("desc").first();
    return latest ? toOfficialUploadData(ctx, latest) : null;
  },
});

/**
 * the official upload before the latest one, null if there is none
 */
export const getPreviousOfficialUploadData = query({
  handler: async (ctx): Promise<OfficialUploadData | null> => {
    const [, previous] = await ctx.db
      .query("officialUploads")
      .order("desc")
      .take(2);
    return previous ? toOfficialUploadData(ctx, previous) : null;
  },
});

/**
 * the id of the upload with the given file hash, null if there is none
 */
export const getUploadIdFromHash = internalQuery({
  args: { hash: v.string() },
  handler: async (ctx, args): Promise<Id<"uploads"> | null> => {
    const upload = await ctx.db
      .query("uploads")
      .withIndex("by_hash", (q) => q.eq("hash", args.hash))
      .first();
    return upload?._id ?? null;
  },
});

async function toOfficialUploadData(
  ctx: QueryCtx,
  doc: Doc<"officialUploads">,
): Promise<OfficialUploadData> {
  return {
    ...(await getUploadData(ctx, doc)),
    officialUploadId: doc._id,
    officialUploadTime: doc._creationTime,
    comments: doc.comments,
  };
}

/**
 * Helper function to return an upload data from the given userOrOfficialUpload
 *
 * @param ctx
 * @param userOrOfficialUpload
 * @returns
 */
async function getUploadData(
  ctx: QueryCtx,
  userOrOfficialUpload: { uploadId: Id<"uploads">; displayName: string },
): Promise<UploadData> {
  const upload = await ctx.db.get("uploads", userOrOfficialUpload.uploadId);

  if (!upload) {
    throw new Error("user upload contains non existing upload id");
  }

  const storageUrl = await ctx.storage.getUrl(upload.storageId);

  if (!storageUrl) {
    throw new Error("upload contains a non existing storage id");
  }

  return {
    displayName: userOrOfficialUpload.displayName,
    semester: upload.semester,
    storageUrl,
  } satisfies UploadData;
}
