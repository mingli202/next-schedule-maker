import { v } from "convex/values";
import { query, QueryCtx } from "../_generated/server";
import { getUserIdFromFirebaseId } from "../user/helpers";
import { OfficialUploadData, UploadData, UserUploadData } from "../types";
import { Doc, Id } from "../_generated/dataModel";
import type { OfficialSemesterPeriod } from "../schedules/semester";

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
 * The official uploads, oldest first, to tell which semester the schedules
 * without one are for
 */
export const getOfficialSemesterHistory = query({
  handler: (ctx): Promise<OfficialSemesterPeriod[]> =>
    officialSemesterHistory(ctx),
});

/**
 * The official uploads, oldest first. There are only a few per semester
 */
export async function officialSemesterHistory(
  ctx: QueryCtx,
): Promise<OfficialSemesterPeriod[]> {
  const officials = await ctx.db.query("officialUploads").collect();
  return Promise.all(
    officials.map(async (official) => ({
      semester: (await uploadOf(ctx, official)).semester,
      since: official._creationTime,
    })),
  );
}

export type CurrentSemester = {
  semester: string;
  /** the first official upload of the current run of this semester */
  startedBy: Id<"officialUploads">;
};

/**
 * The semester of the latest official upload and the official upload that
 * made it the current one, null if there is no official upload
 */
export async function currentSemester(
  ctx: QueryCtx,
): Promise<CurrentSemester | null> {
  let current: CurrentSemester | null = null;

  // official uploads are rare, walking back to the semester's first is cheap
  for await (const official of ctx.db.query("officialUploads").order("desc")) {
    const { semester } = await uploadOf(ctx, official);
    if (current && semester !== current.semester) {
      break;
    }
    current = { semester, startedBy: official._id };
  }

  return current;
}

async function uploadOf(ctx: QueryCtx, official: Doc<"officialUploads">) {
  const upload = await ctx.db.get("uploads", official.uploadId);
  if (!upload) {
    throw new Error("official upload contains non existing upload id");
  }
  return upload;
}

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
    storageId: upload.storageId,
    storageUrl,
  } satisfies UploadData;
}

/**
 * The download URL of an upload's sections file, or of one a refresh replaced
 * and that is not deleted yet. null for any other id. For the CDN-cached
 * /api/sections/<storageId> route: only these files can be served through it
 * */
export const getSectionsUrl = query({
  args: { storageId: v.string() },
  handler: async (ctx, args): Promise<string | null> => {
    const storageId = ctx.db.system.normalizeId("_storage", args.storageId);
    if (!storageId) {
      return null;
    }

    const [upload, replaced] = await Promise.all([
      ctx.db
        .query("uploads")
        .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
        .first(),
      ctx.db
        .query("replacedSections")
        .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
        .first(),
    ]);

    return upload || replaced ? ctx.storage.getUrl(storageId) : null;
  },
});
