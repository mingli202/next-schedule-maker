import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import type { Rating } from "../types.generated";

/**
 * Gets the ratings of the given profs, keyed by prof.
 * Profs without a rating are left out.
 */
export const getRatingsByProf = internalQuery({
  args: { profs: v.array(v.string()) },
  handler: async (ctx, { profs }): Promise<Record<string, Rating>> => {
    const unique = [...new Set(profs)].filter((prof) => prof !== "");

    const entries = await Promise.all(
      unique.map(async (prof) => {
        const doc = await ctx.db
          .query("ratings")
          .withIndex("by_prof", (q) => q.eq("prof", prof))
          .first();
        if (!doc) return undefined;

        const { _id, _creationTime, ...rating } = doc;
        return [prof, rating] as const;
      }),
    );

    return Object.fromEntries(entries.filter((e) => e !== undefined));
  },
});
