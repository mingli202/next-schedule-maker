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
  },
});

export default app;
