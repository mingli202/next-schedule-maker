import { v } from "convex/values";
import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { internalQuery } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import type { Rating } from "../types.generated";
import { uniqueProfs } from "./helpers";

// prof names aren't ASCII (accents), so they can't be keys of convex objects:
// these return arrays instead of records keyed by prof

/**
 * Gets the ratings of the given profs. Profs without a rating are left out.
 */
export const getRatingsOfProfs = internalQuery({
  args: { profs: v.array(v.string()) },
  handler: async (ctx, { profs }): Promise<Rating[]> => {
    const docs = await Promise.all(
      uniqueProfs(profs).map((prof) =>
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
 * A page of the known pid (or null when not found) of every rated prof
 */
export const getKnownPidsPage = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (
    ctx,
    { paginationOpts },
  ): Promise<PaginationResult<{ prof: string; pId: string | null }>> => {
    const result = await ctx.db.query("ratings").paginate(paginationOpts);
    return {
      ...result,
      page: result.page.map(({ prof, pId }) => ({ prof, pId })),
    };
  },
});

function withoutSystemFields({
  _id,
  _creationTime,
  ...rating
}: Doc<"ratings">): Rating {
  return rating;
}
