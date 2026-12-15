import { PostHog } from "@posthog/convex";
import { components } from "./_generated/api";
import { env } from "./_generated/server";

const isConfigured = Boolean(env.POSTHOG_PROJECT_TOKEN?.trim());

if (!isConfigured && env.ENV !== "PROD") {
  console.warn(
    "POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once POSTHOG_PROJECT_TOKEN is configured",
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
