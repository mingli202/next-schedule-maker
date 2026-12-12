import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import type { Rating } from "../types.generated";

// prof names aren't ASCII (accents), so they can't be keys of convex objects:
// these return arrays instead of records keyed by prof

/**
 * Gets the ratings of the given profs. Profs without a rating are left out.
 */
export const getRatingsOfProfs = internalQuery({
  args: { profs: v.array(v.string()) },
  handler: async (ctx, { profs }): Promise<Rating[]> => {
    const unique = [...new Set(profs)].filter((prof) => prof !== "");

    const docs = await Promise.all(
      unique.map((prof) =>
        ctx.db
          .query("ratings")
          .withIndex("by_prof", (q) => q.eq("prof", prof))
          .first(),
      ),
    );

    return docs.filter((doc) => doc !== null).map(withoutSystemFields);
  },
});

/**
 * The known pid (or null when not found) of every rated prof
 */
export const getKnownPids = internalQuery({
  handler: async (ctx): Promise<{ prof: string; pId: string | null }[]> => {
    const ratings = await ctx.db.query("ratings").collect();
    return ratings.map(({ prof, pId }) => ({ prof, pId }));
  },
});

function withoutSystemFields({
  _id,
  _creationTime,
  ...rating
}: Doc<"ratings">): Rating {
  return rating;
}
