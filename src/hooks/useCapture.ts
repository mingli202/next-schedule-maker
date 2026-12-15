import { usePostHog } from "@posthog/react";
import type { PostHog } from "posthog-js";
import { useCallback } from "react";

const isPostHogConfigured = Boolean(
  import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim(),
);

/** Most captures kept until PostHog is loaded, the oldest are dropped first */
const MAX_PENDING_CAPTURES = 100;

type PendingCapture = {
  event: string;
  properties?: Record<string, unknown>;
  timestamp: Date;
};

/**
 * Captures made before `posthog.init` ran, which posthog-js would discard.
 * Effects of the first render run before PostHogProvider's, which inits it.
 * */
const pendingCaptures: PendingCapture[] = [];

/**
 * Sends the captures made before PostHog was loaded. Passed as the `loaded`
 * option of PostHogProvider.
 * */
export function flushPendingCaptures(posthog: Pick<PostHog, "capture">) {
  for (const { event, properties, timestamp } of pendingCaptures.splice(0)) {
    posthog.capture(event, properties, { timestamp });
  }
}

/**
 * Returns a stable function that captures a PostHog event on the current
 * (already identified) user. It is a no-op when PostHog is not configured.
 * Never pass PII (emails, names, free text) in the properties.
 * */
export function useCapture() {
  const posthog = usePostHog();

  return useCallback(
    (event: string, properties?: Record<string, unknown>) => {
      if (!isPostHogConfigured) {
        return;
      }

      if (!posthog.__loaded) {
        if (pendingCaptures.length >= MAX_PENDING_CAPTURES) {
          pendingCaptures.shift();
        }
        pendingCaptures.push({ event, properties, timestamp: new Date() });
        return;
      }

      posthog.capture(event, properties);
    },
    [posthog],
  );
}
