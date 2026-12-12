import { v } from "convex/values";
import { internalAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { isBlankProf } from "./helpers";
import { RATINGS_BATCH_SIZE, scrapeWithRetry } from "./scrape";

/**
 * Re-scrapes the ratings of every known prof except `skip` (the profs just
 * scraped by an upload), in the background. Each run scrapes one page of the
 * ratings table then schedules the next, so no single action runs long as the
 * table grows.
 *
 * A batch that still fails after its retry is skipped, unless the failure
 * would repeat for every batch (e.g. a wrong secret), which stops the refresh.
 */
export const refreshKnownRatings = internalAction({
  args: {
    skip: v.array(v.string()),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (ctx, { skip, cursor }): Promise<void> => {
    const { page, isDone, continueCursor } = await ctx.runQuery(
      internal.ratings.queries.getKnownPidsPage,
      { paginationOpts: { numItems: RATINGS_BATCH_SIZE, cursor } },
    );

    const skipped = new Set(skip);
    const batch = page.filter(
      ({ prof }) => !skipped.has(prof) && !isBlankProf(prof),
    );

    if (batch.length > 0) {
      const scraped = await scrapeWithRetry({
        pids: Object.fromEntries(batch.map(({ prof, pId }) => [prof, pId])),
        profs: [],
      });

      if (scraped.ok) {
        await ctx.runMutation(internal.ratings.mutations.upsertRatings, {
          ratings: scraped.ratings,
        });
      } else if (!scraped.retryable) {
        console.error("stopping the ratings refresh");
        return;
      } else {
        console.error(`skipping a batch of ${batch.length} profs`);
      }
    }

    if (!isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.ratings.actions.refreshKnownRatings,
        { skip, cursor: continueCursor },
      );
    }
  },
});
