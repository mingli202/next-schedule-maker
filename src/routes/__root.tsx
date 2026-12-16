import { convexQuery } from "@convex-dev/react-query";
import { TanStackDevtools } from "@tanstack/react-devtools";
import {
  createRootRouteWithContext,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import { api } from "convex/_generated/api";
import { useEffect, useLayoutEffect } from "react";
import { useDataSourceSync } from "src/hooks";
import { initAnalytics } from "src/lib/analytics";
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
        // only the weights and styles used: every face listed is an @font-face
        // rule in this render blocking stylesheet
        href: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,300..700&family=Poppins:ital,wght@0,300;0,400;0,500;0,600;0,700;1,400&display=swap",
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

function RootDocument({ children }: { children: React.ReactNode }) {
  useDataSourceSync();
  const data = useSectionStore();

  // Only when the store changes, posting copies the whole store to the worker.
  // A layout effect, not a passive one: it runs before the children's passive
  // effects, so the worker has the store before e.g. the first search is sent
  useLayoutEffect(() => {
    postWorkerMessage({ type: "init", sectionStore: data });
  }, [data]);

  useEffect(() => {
    initAnalytics();

    return () => {
      terminateWorker();
    };
  }, []);

  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="dark font-body h-screen w-screen overflow-x-hidden text-sm antialiased md:text-base">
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
        <Scripts />
      </body>
    </html>
  );
}
