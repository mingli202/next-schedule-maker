import posthog from "posthog-js";

type LogAttributes = Record<string, string | number | boolean>;

const isPostHogConfigured = Boolean(
  import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim(),
);

function send(
  level: "info" | "warn" | "error",
  message: string,
  attributes?: LogAttributes,
) {
  // Logging must never break the app, and does nothing until posthog-js is initialised.
  if (!isPostHogConfigured || typeof window === "undefined") {
    return;
  }

  try {
    if (posthog.__loaded) {
      posthog.logger[level](message, attributes);
    }
  } catch {
    // ignore log delivery failures
  }
}

/**
 * Dedicated PostHog logger. Only lines written through this logger are sent to
 * PostHog Logs; the app's existing console output is not exported.
 * Never pass secrets, request bodies, or user data in the attributes.
 * */
export const posthogLogger = {
  info: (message: string, attributes?: LogAttributes) =>
    send("info", message, attributes),
  warn: (message: string, attributes?: LogAttributes) =>
    send("warn", message, attributes),
  error: (message: string, attributes?: LogAttributes) =>
    send("error", message, attributes),
};

/**
 * Sends a handled error to PostHog Error Tracking. Does nothing until
 * posthog-js is initialised. Never pass user data in the properties.
 * */
export function captureClientException(
  error: unknown,
  properties?: LogAttributes,
) {
  if (!isPostHogConfigured || typeof window === "undefined") {
    return;
  }

  try {
    if (posthog.__loaded) {
      posthog.captureException(error, properties);
    }
  } catch {
    // ignore error delivery failures
  }
}
