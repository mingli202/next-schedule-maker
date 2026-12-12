import { query, QueryCtx } from "../_generated/server";
import { getUserIdFromFirebaseId } from "../user/helpers";
import { OfficialUploadData, UploadData, UserUploadData } from "../types";
import { Doc, Id } from "../_generated/dataModel";
import type { CurrentSemester } from "../schedules/semester";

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
 * the semester of the latest official upload and since when it is the
 * current one, null if there is no official upload
 */
export const getCurrentSemester = query({
  handler: (ctx): Promise<CurrentSemester | null> => currentSemester(ctx),
});

/**
 * The semester of the latest official upload and the creation time of the
 * first official upload of that semester, null if there is no official upload
 */
export async function currentSemester(
  ctx: QueryCtx,
): Promise<CurrentSemester | null> {
  let current: CurrentSemester | null = null;

  // official uploads are rare, walking back to the semester's first is cheap
  for await (const official of ctx.db.query("officialUploads").order("desc")) {
    const upload = await ctx.db.get("uploads", official.uploadId);
    if (!upload) {
      throw new Error("official upload contains non existing upload id");
    }
    if (current && upload.semester !== current.semester) {
      break;
    }
    current = { semester: upload.semester, since: official._creationTime };
  }

  return current;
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
    storageUrl,
  } satisfies UploadData;
}
