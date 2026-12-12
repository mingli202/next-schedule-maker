import { v } from "convex/values";
import { internalMutation } from "../_generated/server";
import { Rating } from "../types.generated";

/**
 * Inserts the given ratings, or replaces the existing rating of the same prof
 */
export const upsertRatings = internalMutation({
  args: { ratings: v.array(Rating) },
  handler: async (ctx, { ratings }) => {
    const existing = new Map(
      (await ctx.db.query("ratings").collect()).map((doc) => [doc.prof, doc]),
    );

    for (const rating of ratings) {
      const doc = existing.get(rating.prof);
      if (!doc) {
        await ctx.db.insert("ratings", rating);
      } else if (!isSameRating(doc, rating)) {
        await ctx.db.replace(doc._id, rating);
      }
    }
  },
});

function isSameRating(a: Rating, b: Rating) {
  return (Object.keys(b) as (keyof Rating)[]).every((key) => a[key] === b[key]);
}
