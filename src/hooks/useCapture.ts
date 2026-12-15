import { usePostHog } from "@posthog/react";
import type { PostHog } from "posthog-js";
import { useCallback } from "react";

const isPostHogConfigured = Boolean(
  import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim(),
);

/** Most captures kept until PostHog is ready, the oldest are dropped first */
const MAX_PENDING_CAPTURES = 100;

type PendingCapture = {
  event: string;
  properties?: Record<string, unknown>;
  timestamp: Date;
};

/**
 * Captures made before PostHog is ready, see {@link isReady}. posthog-js
 * discards captures made before `posthog.init`, and effects of the first render
 * run before PostHogProvider's, which inits it.
 * */
const pendingCaptures: PendingCapture[] = [];

type LoadedPostHog = Pick<PostHog, "capture" | "set_config">;

let loadedPostHog: LoadedPostHog | null = null;
let isIdentityReconciled = false;
const loadedListeners = new Set<() => void>();

/**
 * Captures go to the right person once PostHog is loaded and its identity
 * matches the auth state: PostHog keeps the last identified user across page
 * loads, who may since have signed out or switched account.
 * */
const isReady = () => loadedPostHog !== null && isIdentityReconciled;

function flushPendingCaptures() {
  if (!loadedPostHog || !isReady()) {
    return;
  }

  for (const { event, properties, timestamp } of pendingCaptures.splice(0)) {
    loadedPostHog.capture(event, properties, { timestamp });
  }
}

/** The `loaded` option of PostHogProvider */
export function onPostHogLoaded(posthog: LoadedPostHog) {
  loadedPostHog = posthog;
  for (const listener of loadedListeners) {
    listener();
  }
  flushPendingCaptures();
}

/** For `useSyncExternalStore`, with {@link isPostHogLoaded} */
export function subscribePostHogLoaded(listener: () => void) {
  loadedListeners.add(listener);
  return () => {
    loadedListeners.delete(listener);
  };
}

export const isPostHogLoaded = () => loadedPostHog !== null;

/**
 * Called once the PostHog identity matches the resolved auth state, sends the
 * captures made until then.
 * */
export function onPostHogIdentityReconciled() {
  // automatic pageviews are off until now, see `capture_pageview` in __root
  if (!isIdentityReconciled && loadedPostHog) {
    loadedPostHog.set_config({ capture_pageview: "history_change" });
    loadedPostHog.capture("$pageview", { title: document.title });
  }

  isIdentityReconciled = true;
  flushPendingCaptures();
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

      if (!isReady()) {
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
