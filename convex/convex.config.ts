import posthog from "@posthog/convex/events-only/convex.config.js";
import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    ENV: v.union(v.literal("DEV"), v.literal("PROD")),
    DEV_FIREBASE_PROJECT_ID: v.string(),
    FIREBASE_PROJECT_ID: v.string(),
    BACKEND_URL: v.string(),
    /** shared with the backend, authorizes scraping the ratings */
    RATINGS_SCRAPE_SECRET: v.string(),
    /** Discord webhook new feedback is posted to, unset to not be notified */
    DISCORD_FEEDBACK_WEBHOOK_URL: v.optional(v.string()),
    /** PostHog project token, unset to not send server-side analytics */
    POSTHOG_PROJECT_TOKEN: v.optional(v.string()),
    /** PostHog ingestion host, defaults to US Cloud */
    POSTHOG_HOST: v.optional(v.string()),
  },
});

// event-only variant: no feature flag cron and no tables, so it only uses
// function calls when an event is captured
app.use(posthog, {
  env: {
    POSTHOG_PROJECT_TOKEN: app.env.POSTHOG_PROJECT_TOKEN,
    POSTHOG_HOST: app.env.POSTHOG_HOST,
  },
});

export default app;
