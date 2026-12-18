import { ConvexQueryClient } from "@convex-dev/react-query";
import { QueryClient } from "@tanstack/react-query";
import { createRouter, ErrorComponent } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { NotFound } from "./components/root";
import { TooltipProvider } from "./components/ui/tooltip";
import { ConvexClientProvider } from "./integrations/ConvexClientProvider";
import { captureClientException } from "./lib/analytics";
import { officialSemesterHistoryQueryOptions } from "./lib/store/section";
// Import the generated route tree
import { routeTree } from "./routeTree.gen";
import type { ConvexReactClient } from "convex/react";
import type { JSX } from "react";

const Wrap =
  (convexClient: ConvexReactClient) =>
  ({ children }: { children: JSX.Element }) => (
    <ConvexClientProvider client={convexClient}>
      <TooltipProvider>{children}</TooltipProvider>
    </ConvexClientProvider>
  );

// Create a new router instance
export const getRouter = () => {
  const CONVEX_URL = import.meta.env.VITE_CONVEX_URL;

  if (!CONVEX_URL) {
    throw new Error("Missing convex url!");
  }

  const convexQueryClient = new ConvexQueryClient(CONVEX_URL);

  const queryClient: QueryClient = new QueryClient({
    defaultOptions: {
      queries: {
        queryKeyHashFn: convexQueryClient.hashFn(),
        queryFn: convexQueryClient.queryFn(),
      },
    },
  });

  // the semester history is hydrated from the server render, which builds it
  // with the defaults: without this it gets the default gcTime, not its own
  const semesterHistory = officialSemesterHistoryQueryOptions();
  queryClient.setQueryDefaults(semesterHistory.queryKey, {
    gcTime: semesterHistory.gcTime,
  });

  convexQueryClient.connect(queryClient);

  const router = createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: "intent",

    scrollRestoration: true,
    defaultPreloadStaleTime: 0,

    defaultNotFoundComponent: () => <NotFound />,
    // Route render errors are caught by the router's error boundary and never
    // reach window.onerror, so report them to PostHog here.
    defaultOnCatch: (error) => captureClientException(error),
    defaultErrorComponent: ({ error }) => <ErrorComponent error={error} />,
    defaultStructuralSharing: true,

    Wrap: Wrap(convexQueryClient.convexClient),
  });
  setupRouterSsrQueryIntegration({
    router,
    queryClient,
  });

  return router;
};

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
