import { PostHog } from "@posthog/convex";
import { components } from "./_generated/api";
import { env } from "./_generated/server";

const isConfigured = Boolean(env.POSTHOG_PROJECT_TOKEN?.trim());

// dev deployments leave it unset on purpose, only production loses real data
if (!isConfigured && env.ENV === "PROD") {
  console.error(
    "POSTHOG_PROJECT_TOKEN is not set, server-side analytics are off and every event is dropped. Set it with `bunx convex env set POSTHOG_PROJECT_TOKEN <token> --prod`",
  );
}

/**
 * Server-side PostHog client. Captures are scheduled with the mutation or
 * action, so they never block it, and a mutation that throws drops its
 * captures. Use the Firebase uid as the distinct id, the same id the browser
 * identifies with. Never pass PII (emails, names, free text) in properties.
 *
 * Disabled (every call is a no-op) when POSTHOG_PROJECT_TOKEN is not set,
 * e.g. on dev deployments and in tests.
 * */
export const posthog = new PostHog(components.posthog, {
  disabled: !isConfigured,
});
