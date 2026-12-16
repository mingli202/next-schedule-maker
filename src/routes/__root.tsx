import { convexQuery } from "@convex-dev/react-query";
import { TanStackDevtools } from "@tanstack/react-devtools";
import {
  createRootRouteWithContext,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import { PostHogProvider } from "@posthog/react";
import { api } from "convex/_generated/api";
import { useEffect } from "react";
import { onPostHogLoaded, useDataSourceSync } from "src/hooks";
import { officialToSource } from "src/lib/store/data-source";
import {
  sectionStoreQueryOptions,
  useSectionStore,
} from "src/lib/store/section";
import { postWorkerMessage, terminateWorker } from "src/lib/store/worker";
import type { RouterContext } from "src/types";
import appCss from "./globals.css?url";

export const Route = createRootRouteWithContext<RouterContext>()({
  head: () => ({
    meta: [
      {
        charSet: "utf-8",
      },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1",
      },
      {
        title: "JAC Dream Schedule Builder",
      },
      {
        name: "description",
        content:
          "John Abbott College (JAC) Dream Schedule Builder Home Page. An interactive schedule builder for John Abbott College (JAC) students. By using our advanced filtering options, you can make your dream schedule in seconds!",
      },
      {
        name: "author",
        content: "Ming Li Liu",
      },
      {
        name: "creator",
        content: "Ming Li Liu",
      },
      {
        name: "generator",
        content: "Tanstack Start",
      },
      {
        name: "applicationName",
        content: "JAC Dream Schedule Builder",
      },
      {
        name: "keywords",
        content: [
          "Schedule Maker",
          "Schedule Builder",
          "Schedule Visualiser",
          "John Abbott College",
          "JAC",
          "Dream Schedule Maker",
          "Editor",
          "Schedule Planner",
          "Next Js",
          "React",
          "Javascript",
          "JS",
          "TailwindCss",
        ].join(", "),
      },
      {
        name: "google-site-verification",
        content: "cSh40L1cc_UacQ_WYgMrNFYCIdZcRopjr8AWnUyDCoY",
      },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      {
        rel: "manifest",
        href: "/manifest.json",
      },
      {
        rel: "preconnect",
        href: "https://fonts.googleapis.com",
      },
      {
        rel: "preconnect",
        href: "https://fonts.gstatic.com",
        crossOrigin: "anonymous",
      },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,100..900;1,9..144,100..900&family=Poppins:ital,wght@0,100;0,200;0,300;0,400;0,500;0,600;0,700;0,800;0,900;1,100;1,200;1,300;1,400;1,500;1,600;1,700;1,800;1,900&display=swap",
      },
      {
        rel: "icon",
        type: "image/png",
        href: "/assets/logo.png",
      },
    ],
    scripts: [
      import.meta.env.DEV
        ? {
            crossOrigin: "anonymous",
            src: "//unpkg.com/react-scan/dist/auto.global.js",
          }
        : undefined,
    ],
  }),
  loader: async ({ context }) => {
    const [official] = await Promise.all([
      context.queryClient.query(
        convexQuery(api.uploads.queries.getLatestOfficialUploadData, {}),
      ),
      // filters the saved schedules
      context.queryClient.query(
        convexQuery(api.uploads.queries.getOfficialSemesterHistory, {}),
      ),
    ]);
    await context.queryClient.query(
      sectionStoreQueryOptions(official ? officialToSource(official) : null),
    );
  },
  shellComponent: RootDocument,
});

const rawPosthogToken = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN;
const posthogToken =
  typeof rawPosthogToken === "string" && rawPosthogToken.trim()
    ? rawPosthogToken.trim()
    : undefined;
const posthogHost = import.meta.env.VITE_PUBLIC_POSTHOG_HOST?.trim();

// Only emit the browser console error on the client in development when the token is unconfigured.
if (typeof window !== "undefined" && !posthogToken && import.meta.env.DEV) {
  console.error(
    "VITE_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once VITE_PUBLIC_POSTHOG_PROJECT_TOKEN is configured",
  );
}

function RootDocument({ children }: { children: React.ReactNode }) {
  useDataSourceSync();
  const data = useSectionStore();
  postWorkerMessage({ type: "init", sectionStore: data });

  useEffect(() => {
    return () => {
      terminateWorker();
    };
  }, []);

  const app = (
    <>
      {children}
      <TanStackDevtools
        config={{
          position: "bottom-right",
        }}
        plugins={[
          {
            name: "Tanstack Router",
            render: <TanStackRouterDevtoolsPanel />,
          },
        ]}
      />
    </>
  );

  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="dark font-body h-screen w-screen overflow-x-hidden text-sm antialiased md:text-base">
        {/* Skip PostHogProvider when the project token is missing instead of passing an empty or placeholder apiKey. */}
        {posthogToken ? (
          <PostHogProvider
            apiKey={posthogToken}
            options={{
              ...(posthogHost ? { api_host: posthogHost } : {}),
              ui_host: posthogHost?.includes("eu.")
                ? "https://eu.posthog.com"
                : "https://us.posthog.com",
              defaults: "2026-08-30",
              // its initial pageview would go to the identity PostHog kept from
              // the last visit, which may since have signed out or switched
              // account. Pageviews are turned on with "history_change" and the
              // initial one is sent once the identity matches the auth state,
              // see onPostHogIdentityReconciled
              capture_pageview: false,
              capture_exceptions: true,
              logs: {
                serviceName: "jac-schedule-builder-web",
                environment: import.meta.env.DEV ? "development" : "production",
              },
              debug: import.meta.env.DEV,
              // send what was captured before init, e.g. by first render effects
              loaded: onPostHogLoaded,

              // app is very reactive, we don't want to have to watch DOM element changes
              // the other capture also has what we want to measure
              autocapture: false,
              capture_heatmaps: false,
              disable_session_recording: true,
              advanced_disable_flags: true
            }}
          >
            {app}
          </PostHogProvider>
        ) : (
          app
        )}
        <Scripts />
      </body>
    </html>
  );
}
