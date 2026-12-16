import type { PostHog, PostHogConfig, Properties } from "posthog-js";

/**
 * Browser analytics, with PostHog. posthog-js is large, so it is only fetched
 * once the page is idle (see {@link initAnalytics}) and never when the token is
 * missing. Everything here is a plain module function, not a hook, so using it
 * subscribes components to nothing and never re-renders them.
 *
 * Calls made before PostHog is ready are queued, and every call is sent after
 * the next paint so analytics never delays the UI update of an interaction.
 * Never pass PII (emails, names, free text) in properties or attributes.
 * */

const rawToken = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN;
const token =
  typeof rawToken === "string" && rawToken.trim() ? rawToken.trim() : undefined;
const host = import.meta.env.VITE_PUBLIC_POSTHOG_HOST?.trim();

const isEnabled = token !== undefined && typeof window !== "undefined";

const config: Partial<PostHogConfig> = {
  ...(host ? { api_host: host } : {}),
  ui_host: host?.includes("eu.")
    ? "https://eu.posthog.com"
    : "https://us.posthog.com",
  defaults: "2026-08-30",
  // its initial pageview would go to the identity PostHog kept from the last
  // visit, which may since have signed out or switched account. Pageviews are
  // turned on with "history_change" and the initial one is sent once the
  // identity matches the auth state, see reconcileIdentity
  capture_pageview: false,
  capture_exceptions: true,
  logs: {
    serviceName: "jac-schedule-builder-web",
    environment: import.meta.env.DEV ? "development" : "production",
  },
  debug: import.meta.env.DEV,
  // The app is very reactive, watching every DOM change costs too much, and
  // the manual captures already measure what we want. These override the
  // project settings, which turn them on
  autocapture: false,
  capture_heatmaps: false,
  disable_session_recording: true,
  // no feature flags are used, skips the /flags request on init and identify
  advanced_disable_flags: true,
};

type Send = (posthog: PostHog) => void;

/** Most calls kept until PostHog is ready, the oldest are dropped first */
const MAX_PENDING = 100;

/** Calls made before PostHog is ready, see {@link isReady} */
const pending: Send[] = [];
/** Calls waiting for the next paint, see {@link sendAfterPaint} */
const afterPaint: Send[] = [];
let isAfterPaintScheduled = false;

let posthog: PostHog | null = null;
let isInitStarted = false;
/** undefined while the auth state is loading, null when signed out */
let authUid: string | null | undefined;
let isIdentityReconciled = false;

/**
 * Calls go to the right person once PostHog is loaded and its identity matches
 * the auth state: PostHog keeps the last identified user across page loads,
 * who may since have signed out or switched account.
 * */
const isReady = () => posthog !== null && isIdentityReconciled;

function run(send: Send) {
  if (!posthog) {
    return;
  }

  try {
    send(posthog);
  } catch (e) {
    // analytics must never break the app
    if (import.meta.env.DEV) {
      console.error("PostHog call failed", e);
    }
  }
}

function flushAfterPaint() {
  isAfterPaintScheduled = false;
  for (const send of afterPaint.splice(0)) {
    run(send);
  }
}

/**
 * Sends after the next paint, so the interaction's UI update comes first. A
 * hidden page does not paint, it sends right away instead, e.g. on pagehide.
 * */
function sendAfterPaint(send: Send) {
  if (document.visibilityState === "hidden") {
    run(send);
    return;
  }

  afterPaint.push(send);
  if (isAfterPaintScheduled) {
    return;
  }

  isAfterPaintScheduled = true;
  requestAnimationFrame(() => {
    setTimeout(flushAfterPaint, 0);
  });
}

function whenReady(send: Send) {
  if (!isEnabled) {
    return;
  }

  if (isReady()) {
    sendAfterPaint(send);
    return;
  }

  if (pending.length >= MAX_PENDING) {
    pending.shift();
  }
  pending.push(send);
}

/**
 * @param isLoading whether PostHog is still running its `loaded` callback, it
 * then sends the initial pageview itself once the callback returns
 * */
function reconcileIdentity(isLoading = false) {
  if (!posthog || authUid === undefined) {
    return;
  }

  // what was captured until now belongs to the previous identity
  flushAfterPaint();

  const uid = authUid;
  // through run: this is called from React effects outside any error
  // boundary, a throwing PostHog call (e.g. the private _isIdentified changing
  // in an update) must not take the page down
  run((ph) => {
    if (uid) {
      if (ph._isIdentified() && ph.get_distinct_id() !== uid) {
        ph.reset();
      }
      // the uid only, no email or name: never send PII to PostHog
      ph.identify(uid);
    } else if (ph._isIdentified()) {
      // signed out: leave the identified session so the next user starts clean
      ph.reset();
    }
  });

  if (isIdentityReconciled) {
    return;
  }

  isIdentityReconciled = true;
  // before the initial pageview: these happened before it was recorded and
  // may come from an earlier page, they must not get its $pageview_id
  for (const send of pending.splice(0)) {
    run(send);
  }
  run((ph) => {
    ph.set_config({ capture_pageview: "history_change" });
    if (!isLoading) {
      // PostHog only sends the initial pageview right after `loaded`
      ph.capture("$pageview", { title: document.title });
    }
  });
}

/**
 * Sends what waits for a paint before the path changes: PostHog captures the
 * new page's $pageview right after, and these belong to the page they
 * happened on. Routers write the history after the click handler that
 * captured, but before the next paint.
 * */
function flushBeforeNavigation() {
  const isPathChanging = (url: string | URL | null | undefined) => {
    if (url == null) {
      return false;
    }
    try {
      return new URL(url, location.href).pathname !== location.pathname;
    } catch {
      return false;
    }
  };

  for (const method of ["pushState", "replaceState"] as const) {
    const original = history[method];
    history[method] = function (
      this: History,
      data: unknown,
      unused: string,
      url?: string | URL | null,
    ) {
      // search params change on every keystroke, only a new page flushes
      if (isPathChanging(url)) {
        flushAfterPaint();
      }
      original.call(this, data, unused, url);
    };
  }

  // registered before PostHog's listener, so it runs before its $pageview
  window.addEventListener("popstate", flushAfterPaint, { capture: true });
}

/**
 * Fetches and starts PostHog once the page is idle. Call once on the client,
 * from an effect. Does nothing when the token is missing.
 * */
export function initAnalytics() {
  if (isInitStarted || typeof window === "undefined") {
    return;
  }
  isInitStarted = true;

  if (!token) {
    if (import.meta.env.DEV) {
      console.error(
        "VITE_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once VITE_PUBLIC_POSTHOG_PROJECT_TOKEN is configured",
      );
    }
    return;
  }

  // rAF does not run on a hidden page, send what waits for a paint
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushAfterPaint();
    }
  });
  flushBeforeNavigation();

  const load = () => {
    import("posthog-js")
      .then(({ default: instance }) => {
        instance.init(token, {
          ...config,
          loaded: () => {
            posthog = instance;
            reconcileIdentity(true);
          },
        });
      })
      .catch((e) => {
        if (import.meta.env.DEV) {
          console.error("Failed to load PostHog", e);
        }
      });
  };

  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(load, { timeout: 5000 });
  } else {
    setTimeout(load, 1);
  }
}

/**
 * Syncs the PostHog identity with the auth state. Captures wait for the first
 * call, see {@link isReady}.
 * @param uid the Firebase uid, null when signed out
 * */
export function setAnalyticsUser(uid: string | null) {
  // what was queued belongs to the previous user, PostHog would send it as
  // the new one. Queued while auth was loading belongs to the first identity
  if (authUid !== undefined && authUid !== uid) {
    pending.length = 0;
  }
  authUid = uid;
  reconcileIdentity();
}

/**
 * Captures a PostHog event on the current (already identified) user. A no-op
 * when PostHog is not configured.
 * */
export function capture(event: string, properties?: Properties) {
  if (!isEnabled) {
    return;
  }

  // sent later, keep when and where it happened: PostHog reads the URL when
  // sending. The hash is left out, as PostHog does (disable_capture_url_hashes)
  const timestamp = new Date();
  const page = {
    $current_url: location.origin + location.pathname + location.search,
    $host: location.host,
    $pathname: location.pathname,
  };
  whenReady((posthog) =>
    posthog.capture(event, { ...page, ...properties }, { timestamp }),
  );
}

type LogAttributes = Record<string, string | number | boolean>;

const log =
  (level: "info" | "warn" | "error") =>
  (message: string, attributes?: LogAttributes) =>
    whenReady((posthog) => posthog.logger[level](message, attributes));

/**
 * Dedicated PostHog logger. Only lines written through this logger are sent to
 * PostHog Logs; the app's existing console output is not exported.
 * Never pass secrets, request bodies, or user data in the attributes.
 * */
export const posthogLogger = {
  info: log("info"),
  warn: log("warn"),
  error: log("error"),
};

/**
 * Sends a handled error to PostHog Error Tracking. Never pass user data in the
 * properties.
 * */
export function captureClientException(
  error: unknown,
  properties?: LogAttributes,
) {
  whenReady((posthog) => posthog.captureException(error, properties));
}
