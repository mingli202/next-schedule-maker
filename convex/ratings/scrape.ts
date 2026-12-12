import { z } from "zod";
import { type ActionCtx, env } from "../_generated/server";
import { internal } from "../_generated/api";
import { Rating } from "../../src/types/generated";

/**
 * Profs scraped per request to the backend. The backend is a vercel function
 * with a 30s max duration, and a prof takes up to two ratemyprofessors
 * requests, so keep each batch well under that.
 */
export const RATINGS_BATCH_SIZE = 40;

export type ScrapeRequest = {
  /** the known pid (or null when not found) of profs already rated */
  pids: Record<string, string | null>;
  /** profs without a rating yet */
  profs: string[];
};

export type ScrapeResult =
  | { ok: true; ratings: Rating[] }
  /** `retryable` when trying again could succeed, e.g. on a timeout */
  | { ok: false; retryable: boolean };

/**
 * Scrapes the ratings of `profs` into the ratings table, one batch at a time,
 * using the pid of the profs already rated. Batches scraped before a failure
 * stay saved.
 * @returns false when a batch failed
 */
export async function scrapeIntoTable(
  ctx: ActionCtx,
  profs: string[],
  known: { prof: string; pId: string | null }[],
): Promise<boolean> {
  const pidOf = new Map(known.map(({ prof, pId }) => [prof, pId]));

  for (let i = 0; i < profs.length; i += RATINGS_BATCH_SIZE) {
    const batch = profs.slice(i, i + RATINGS_BATCH_SIZE);
    const scraped = await scrapeWithRetry({
      // a plain object is fine here, only convex values need ASCII keys
      pids: Object.fromEntries(
        batch.filter((p) => pidOf.has(p)).map((p) => [p, pidOf.get(p)!]),
      ),
      profs: batch.filter((p) => !pidOf.has(p)),
    });
    if (!scraped.ok) {
      return false;
    }
    await ctx.runMutation(internal.ratings.mutations.upsertRatings, {
      ratings: scraped.ratings,
    });
  }

  return true;
}

/**
 * {@link scrapeRatings}, tried a second time when the first failure is
 * retryable
 */
export async function scrapeWithRetry(
  body: ScrapeRequest,
): Promise<ScrapeResult> {
  const first = await scrapeRatings(body);
  return first.ok || !first.retryable ? first : scrapeRatings(body);
}

/**
 * Scrapes the ratings of the known `pids` and of the new `profs` with the
 * fastapi backend
 */
export async function scrapeRatings(
  body: ScrapeRequest,
): Promise<ScrapeResult> {
  let res: Response;
  try {
    res = await fetch(`${env.BACKEND_URL}/ratings/scrape`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Scrape-Secret": env.RATINGS_SCRAPE_SECRET,
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    console.error("ratings scraping backend unreachable", e);
    return { ok: false, retryable: true };
  }

  if (!res.ok) {
    console.error(
      `ratings scraping failed (${res.status}): ${await res.text()}`,
    );
    return { ok: false, retryable: isRetryableStatus(res.status) };
  }

  const parsed = z.array(Rating).safeParse(await res.json().catch(() => null));
  if (!parsed.success) {
    console.error(
      "ratings scraping backend returned malformed data",
      parsed.error,
    );
    return { ok: false, retryable: false };
  }
  return { ok: true, ratings: parsed.data };
}

/**
 * Timeouts, rate limits and server errors can pass on a second try. A 401
 * (wrong secret), a 422 (bad body) or the backend's 503 (scraping disabled,
 * no secret configured) fail the same way every time.
 */
function isRetryableStatus(status: number) {
  return status === 429 || (status >= 500 && status !== 503);
}
