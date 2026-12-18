import { createFileRoute } from "@tanstack/react-router";
import { api } from "convex/_generated/api";
import { ConvexHttpClient } from "convex/browser";

/**
 * How long a copy is cached. A storage file never changes (a new upload is
 * stored under a new id), but it can be deleted, and a cached copy can't be
 * purged: a day bounds how long a deleted upload stays downloadable
 * */
const CACHE_MAX_AGE = 60 * 60 * 24;

/**
 * Longest wait for Convex, a hung one would hold the function open until
 * Vercel kills it
 * */
const CONVEX_TIMEOUT_MS = 10_000;

/**
 * An upload's sections file from Convex storage, cached by Vercel's CDN. Each
 * Convex download counts against its file serving egress, the CDN downloads
 * each file about once per region instead of once per page load
 * */
export const Route = createFileRoute("/api/sections/$storageId")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const convexUrl = import.meta.env.VITE_CONVEX_URL;
        if (!convexUrl) {
          throw new Error("Missing convex url!");
        }

        // stops at the timeout, or once the client is gone. The timeout is
        // cleared once the file's headers arrive: it must not cut the body off
        const controller = new AbortController();
        const timeout = setTimeout(
          () => controller.abort(new Error("Convex timed out")),
          CONVEX_TIMEOUT_MS,
        );
        const signal = AbortSignal.any([request.signal, controller.signal]);

        let res: Response;
        try {
          const url = await new ConvexHttpClient(convexUrl, {
            fetch: ((input, init) =>
              fetch(input, { ...init, signal })) as typeof fetch,
          }).query(api.uploads.queries.getSectionsUrl, {
            storageId: params.storageId,
          });
          if (!url) {
            return new Response("Not found", {
              status: 404,
              headers: { "Cache-Control": "no-store" },
            });
          }

          res = await fetch(url, { signal });
        } catch (error) {
          if (!controller.signal.aborted) {
            throw error;
          }
          // never cache a failure: the next request retries
          return new Response("Timed out fetching sections", {
            status: 504,
            headers: { "Cache-Control": "no-store" },
          });
        } finally {
          clearTimeout(timeout);
        }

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
            "Cache-Control": `public, max-age=${CACHE_MAX_AGE}`,
            // Vercel's CDN only: it strips this header from the response
            "Vercel-CDN-Cache-Control": `max-age=${CACHE_MAX_AGE}`,
          },
        });
      },
    },
  },
});
