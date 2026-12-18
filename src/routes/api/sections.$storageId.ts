import { createFileRoute } from "@tanstack/react-router";
import { api } from "convex/_generated/api";
import { ConvexHttpClient } from "convex/browser";

/** A storage file never changes: a new upload is stored under a new id */
const ONE_YEAR = 60 * 60 * 24 * 365;

/**
 * An upload's sections file from Convex storage, cached by Vercel's CDN. Each
 * Convex download counts against its file serving egress, the CDN downloads
 * each file about once per region instead of once per page load
 * */
export const Route = createFileRoute("/api/sections/$storageId")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const convexUrl = import.meta.env.VITE_CONVEX_URL;
        if (!convexUrl) {
          throw new Error("Missing convex url!");
        }

        const url = await new ConvexHttpClient(convexUrl).query(
          api.uploads.queries.getSectionsUrl,
          { storageId: params.storageId },
        );
        if (!url) {
          return new Response("Not found", {
            status: 404,
            headers: { "Cache-Control": "no-store" },
          });
        }

        const res = await fetch(url);
        if (!res.ok || !res.body) {
          // never cache a failure: the next request retries
          return new Response("Failed to fetch sections", {
            status: 502,
            headers: { "Cache-Control": "no-store" },
          });
        }

        return new Response(res.body, {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": `public, max-age=${ONE_YEAR}, immutable`,
            // Vercel's CDN only: it strips this header from the response
            "Vercel-CDN-Cache-Control": `max-age=${ONE_YEAR}`,
          },
        });
      },
    },
  },
});
