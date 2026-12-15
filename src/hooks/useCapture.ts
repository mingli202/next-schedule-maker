import { usePostHog } from "@posthog/react";
import { useCallback } from "react";

const isPostHogConfigured = Boolean(
  import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim(),
);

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

      posthog.capture(event, properties);
    },
    [posthog],
  );
}
