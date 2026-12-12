import { ActionCtx, env, httpAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { z } from "zod";
import { ParsedPdf, Rating } from "../../src/types/generated";
import { OfficialUploadMetaData } from "../types";
import { corsHeaders } from "../cors";
import type { AddUploadReferenceResult } from "./mutations";
import { profsOf, withRatings } from "../ratings/helpers";

/** Largest pdf accepted, in bytes */
export const MAX_PDF_SIZE = 10 * 1024 * 1024;
/** Room for the multipart framing and the official metadata */
const MAX_REQUEST_SIZE = MAX_PDF_SIZE + 1024 * 1024;

/**
 * hash the given file
 * */
async function hashFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function toBlob<T>(data: T): Blob {
  const json = JSON.stringify(data);
  return new Blob([json], { type: "application/json" });
}

function json(body: unknown, status: number) {
  return Response.json(body, { status, headers: corsHeaders });
}

export const postUpload = httpAction(async (ctx, req) => {
  try {
    return await handleUpload(ctx, req);
  } catch (e) {
    console.error(e);
    return json({ error: "Internal error" }, 500);
  }
});

async function handleUpload(ctx: ActionCtx, req: Request): Promise<Response> {
  if (!(await ctx.auth.getUserIdentity())) {
    return json({ error: "Log in to upload a pdf" }, 401);
  }

  const user = await ctx.runQuery(internal.user.queries.getCurrentUser);
  if (!user) {
    return json({ error: "User not found" }, 403);
  }

  // TODO: let regular users upload their own pdfs
  if (user.role !== "admin") {
    return json({ error: "Only admins can upload pdfs" }, 403);
  }

  const contentLength = Number(req.headers.get("content-length"));
  if (contentLength > MAX_REQUEST_SIZE) {
    return json({ error: "The pdf is too large" }, 413);
  }

  const formData = await req.formData();
  const file = formData.get("file");

  if (!(file instanceof File)) {
    return json({ error: "No file uploaded" }, 400);
  }

  if (file.type !== "application/pdf") {
    return json({ error: "File is not a pdf" }, 400);
  }

  if (file.size > MAX_PDF_SIZE) {
    return json({ error: "The pdf is too large" }, 413);
  }

  const official = parseOfficialMetaData(formData.get("official"));
  if (official === "invalid") {
    return json({ error: "Invalid official metadata" }, 400);
  }

  // re-scraping the ratings sends a request per prof, keep it opt in
  const updateRatings = formData.get("updateRatings") === "true";

  const reference = {
    hash: await hashFile(file),
    displayName: file.name,
    official,
  };

  // reuse the already parsed upload of this pdf, if any
  let { result } = await ctx.runMutation(
    internal.uploads.mutations.addUploadReference,
    reference,
  );

  if (result.type === "missing") {
    const parsed = await parsePdf(file);
    if (!parsed.ok) {
      return json({ error: parsed.error }, parsed.status);
    }

    const { sectionsById } = parsed.parsed;
    const profs = profsOf(sectionsById);

    if (updateRatings && !(await updateAllRatings(ctx, profs))) {
      return json({ error: "Failed to update the ratings" }, 502);
    }

    const ratings = await ctx.runQuery(
      internal.ratings.queries.getRatingsOfProfs,
      { profs },
    );

    const storageId = await ctx.storage.store(
      toBlob(withRatings(sectionsById, ratings)),
    );
    let createdUpload = false;
    try {
      ({ result, createdUpload } = await ctx.runMutation(
        internal.uploads.mutations.addUploadReference,
        {
          ...reference,
          newUpload: { storageId, semester: parsed.parsed.semester },
        },
      ));
    } finally {
      // a concurrent upload of the same pdf won the race, or the mutation failed
      if (!createdUpload) {
        await ctx.storage.delete(storageId);
      }
    }
  }

  return toResponse(result);
}

function toResponse(result: AddUploadReferenceResult): Response {
  switch (result.type) {
    case "user":
      return json({ type: "user", userUploadId: result.userUploadId }, 200);
    case "official":
      return json(
        { type: "official", officialUploadId: result.officialUploadId },
        200,
      );
    case "alreadyOfficial":
      return json(
        { error: "This pdf is already the latest official upload" },
        409,
      );
    case "quotaExceeded":
      return json(
        { error: "You have too many uploads, delete some to upload more" },
        429,
      );
    case "missing":
      throw new Error("upload still missing after parsing");
  }
}

/**
 * parses the `official` form field
 * @returns undefined when absent, "invalid" when malformed
 */
function parseOfficialMetaData(
  entry: FormDataEntryValue | null,
): OfficialUploadMetaData | undefined | "invalid" {
  if (entry === null) {
    return undefined;
  }
  if (typeof entry !== "string") {
    return "invalid";
  }

  let raw: unknown;
  try {
    raw = JSON.parse(entry);
  } catch {
    return "invalid";
  }

  const parsed = OfficialUploadMetaData.safeParse(raw);
  return parsed.success ? parsed.data : "invalid";
}

type ParsePdfResult =
  | { ok: true; parsed: ParsedPdf }
  | { ok: false; status: 400 | 502; error: string };

/**
 * parses the given pdf with the fastapi backend
 */
async function parsePdf(file: File): Promise<ParsePdfResult> {
  const formData = new FormData();
  formData.set("file", file, file.name);

  const failed = {
    ok: false,
    status: 502,
    error: "Failed to parse the pdf",
  } as const;

  let res: Response;
  try {
    res = await fetch(`${env.BACKEND_URL}/sections/parse-pdf`, {
      method: "POST",
      body: formData,
    });
  } catch (e) {
    console.error("pdf parsing backend unreachable", e);
    return failed;
  }

  if (res.ok) {
    const parsed = ParsedPdf.safeParse(await res.json().catch(() => null));
    if (!parsed.success) {
      console.error(
        "pdf parsing backend returned malformed data",
        parsed.error,
      );
      return failed;
    }
    return { ok: true, parsed: parsed.data };
  }

  const text = await res.text();
  if (res.status >= 400 && res.status < 500) {
    const detail = parseDetail(text);
    if (detail !== undefined) {
      return { ok: false, status: 400, error: detail };
    }
  }

  console.error(`pdf parsing failed (${res.status}): ${text}`);
  return failed;
}

/**
 * Profs scraped per request to the backend. The backend is a vercel function
 * with a 30s max duration, and a prof takes up to two ratemyprofessors
 * requests, so keep each batch well under that.
 */
export const RATINGS_BATCH_SIZE = 40;

/**
 * Scrapes the ratings of every known prof and of the new `profs` into the
 * ratings table, one batch at a time. Batches scraped before a failure stay
 * saved.
 * @returns false when a batch failed
 */
async function updateAllRatings(
  ctx: ActionCtx,
  profs: string[],
): Promise<boolean> {
  const known = await ctx.runQuery(internal.ratings.queries.getKnownPids);
  const pidOf = new Map(known.map(({ prof, pId }) => [prof, pId]));

  const all = [...new Set([...pidOf.keys(), ...profs])].filter(
    (prof) => prof.trim() !== "",
  );

  for (let i = 0; i < all.length; i += RATINGS_BATCH_SIZE) {
    const batch = all.slice(i, i + RATINGS_BATCH_SIZE);
    const body = {
      // a plain object is fine here, only convex values need ASCII keys
      pids: Object.fromEntries(
        batch.filter((p) => pidOf.has(p)).map((p) => [p, pidOf.get(p)]),
      ),
      profs: batch.filter((p) => !pidOf.has(p)),
    };

    const ratings = (await scrapeRatings(body)) ?? (await scrapeRatings(body)); // retry once
    if (!ratings) {
      return false;
    }
    await ctx.runMutation(internal.ratings.mutations.upsertRatings, {
      ratings,
    });
  }

  return true;
}

/**
 * scrapes the ratings of the known `pids` and of the new `profs` with the
 * fastapi backend
 * @returns undefined when scraping failed
 */
async function scrapeRatings(body: {
  pids: Record<string, string | null | undefined>;
  profs: string[];
}): Promise<Rating[] | undefined> {
  let res: Response;
  try {
    res = await fetch(`${env.BACKEND_URL}/ratings/scrape`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Scrape-Secret": env.RATINGS_SCRAPE_SECRET,
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    console.error("ratings scraping backend unreachable", e);
    return undefined;
  }

  if (!res.ok) {
    console.error(
      `ratings scraping failed (${res.status}): ${await res.text()}`,
    );
    return undefined;
  }

  const parsed = z.array(Rating).safeParse(await res.json().catch(() => null));
  if (!parsed.success) {
    console.error(
      "ratings scraping backend returned malformed data",
      parsed.error,
    );
    return undefined;
  }
  return parsed.data;
}

/**
 * the string `detail` field of a fastapi error body, if any
 */
function parseDetail(text: string): string | undefined {
  try {
    const body: unknown = JSON.parse(text);
    if (
      typeof body === "object" &&
      body !== null &&
      "detail" in body &&
      typeof body.detail === "string"
    ) {
      return body.detail;
    }
  } catch {
    // not json
  }
  return undefined;
}
