import { ActionCtx, env, httpAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { ParsedPdf } from "../../src/types/generated";
import { OfficialUploadMetaData } from "../types";
import { corsHeaders } from "../cors";
import type { AddUploadReferenceResult } from "./mutations";
import { profsOf, withRatings } from "../ratings/helpers";
import { scrapeIntoTable } from "../ratings/scrape";
import { posthog } from "../posthog";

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

/** Why an upload was rejected, for analytics */
type RejectReason =
  | "unauthenticated"
  | "forbidden"
  | "invalid_request"
  | "too_large"
  | "not_a_schedule"
  | "parse_failed"
  | "ratings_update_failed"
  | "already_official"
  | "quota_exceeded";

/** What happened to an upload, for analytics. Filled in by {@link handleUpload} */
type UploadOutcome = {
  isOfficial?: boolean;
  updateRatings?: boolean;
  /** the pdf was already parsed, its stored sections were reused */
  reusedExisting?: boolean;
  sectionCount?: number;
  /** set by every rejection, an unexpected error has none */
  rejectReason?: RejectReason;
};

export const postUpload = httpAction(async (ctx, req) => {
  const outcome: UploadOutcome = {};
  let distinctId: string | undefined;

  let res: Response;
  try {
    // throws when the token can not be verified, answer with a 500 with cors
    distinctId = (await ctx.auth.getUserIdentity())?.subject;
    res = await handleUpload(ctx, req, distinctId, outcome);
  } catch (e) {
    console.error(e);
    await safely(() => posthog.captureException(ctx, { error: e, distinctId }));
    res = json({ error: "Internal error" }, 500);
  }

  // unauthenticated requests have no person to attribute the upload to
  if (distinctId) {
    await safely(() =>
      posthog.capture(ctx, {
        distinctId,
        event: res.ok ? "pdf_upload_processed" : "pdf_upload_rejected",
        properties: {
          is_official: outcome.isOfficial,
          update_ratings: outcome.updateRatings,
          reused_existing: outcome.reusedExisting,
          section_count: outcome.sectionCount,
          ...(res.ok
            ? {}
            : {
                status: res.status,
                reject_reason: outcome.rejectReason ?? "internal_error",
              }),
        },
      }),
    );
  }

  return res;
});

/** Runs an analytics call, its failure must never change the response */
async function safely(capture: () => Promise<unknown>) {
  try {
    await capture();
  } catch (e) {
    console.error("posthog capture failed", e);
  }
}

async function handleUpload(
  ctx: ActionCtx,
  req: Request,
  /** the subject of the verified identity, undefined when unauthenticated */
  subject: string | undefined,
  outcome: UploadOutcome,
): Promise<Response> {
  const reject = (reason: RejectReason, error: string, status: number) => {
    outcome.rejectReason = reason;
    return json({ error }, status);
  };

  if (!subject) {
    return reject("unauthenticated", "Log in to upload a pdf", 401);
  }

  const user = await ctx.runQuery(internal.user.queries.getCurrentUser);
  if (!user) {
    return reject("forbidden", "User not found", 403);
  }

  // TODO: let regular users upload their own pdfs
  if (user.role !== "admin") {
    return reject("forbidden", "Only admins can upload pdfs", 403);
  }

  const contentLength = Number(req.headers.get("content-length"));
  if (contentLength > MAX_REQUEST_SIZE) {
    return reject("too_large", "The pdf is too large", 413);
  }

  const formData = await req.formData();
  const file = formData.get("file");

  if (!(file instanceof File)) {
    return reject("invalid_request", "No file uploaded", 400);
  }

  if (file.type !== "application/pdf") {
    return reject("invalid_request", "File is not a pdf", 400);
  }

  if (file.size > MAX_PDF_SIZE) {
    return reject("too_large", "The pdf is too large", 413);
  }

  const official = parseOfficialMetaData(formData.get("official"));
  if (official === "invalid") {
    return reject("invalid_request", "Invalid official metadata", 400);
  }

  // re-scraping the ratings sends a request per prof, keep it opt in
  const updateRatings = formData.get("updateRatings") === "true";
  outcome.isOfficial = official !== undefined;
  outcome.updateRatings = updateRatings;

  const reference = {
    hash: await hashFile(file),
    displayName: file.name,
    official,
  };

  if (!updateRatings) {
    // reuse the already parsed upload of this pdf, if any
    const { result } = await ctx.runMutation(
      internal.uploads.mutations.addUploadReference,
      reference,
    );
    if (result.type !== "missing") {
      // a rejected upload reused nothing
      outcome.reusedExisting =
        result.type === "user" || result.type === "official";
      return toResponse(result, outcome);
    }
  }

  // parse even when this pdf is already stored if its ratings must be updated:
  // its stored sections are rebuilt with the fresh ratings
  const parsed = await parsePdf(file);
  if (!parsed.ok) {
    // the backend answers 400 for a pdf that is not a schedule
    return reject(
      parsed.status === 400 ? "not_a_schedule" : "parse_failed",
      parsed.error,
      parsed.status,
    );
  }

  const { sectionsById } = parsed.parsed;
  outcome.sectionCount = Object.keys(sectionsById).length;
  const profs = profsOf(sectionsById);

  let ratings = await ctx.runQuery(internal.ratings.queries.getRatingsOfProfs, {
    profs,
  });

  if (updateRatings) {
    // only this pdf's profs hold up the upload, the other known profs are
    // refreshed in the background
    if (!(await scrapeIntoTable(ctx, profs, ratings))) {
      return reject(
        "ratings_update_failed",
        "Failed to update the ratings",
        502,
      );
    }
    await ctx.scheduler.runAfter(
      0,
      internal.ratings.actions.refreshKnownRatings,
      { skip: profs, cursor: null },
    );
    ratings = await ctx.runQuery(internal.ratings.queries.getRatingsOfProfs, {
      profs,
    });
  }

  const storageId = await ctx.storage.store(
    toBlob(withRatings(sectionsById, ratings)),
  );
  let result: AddUploadReferenceResult;
  let usedNewUpload = false;
  try {
    ({ result, usedNewUpload } = await ctx.runMutation(
      internal.uploads.mutations.addUploadReference,
      {
        ...reference,
        newUpload: { storageId, semester: parsed.parsed.semester },
        refresh: updateRatings,
      },
    ));
  } finally {
    // the pdf was already stored (possibly by a concurrent upload that won the
    // race) and not refreshed, or the mutation failed
    if (!usedNewUpload) {
      await ctx.storage.delete(storageId);
    }
  }

  return toResponse(result, outcome);
}

function toResponse(
  result: AddUploadReferenceResult,
  outcome: UploadOutcome,
): Response {
  switch (result.type) {
    case "user":
      return json({ type: "user", userUploadId: result.userUploadId }, 200);
    case "official":
      return json(
        { type: "official", officialUploadId: result.officialUploadId },
        200,
      );
    case "alreadyOfficial":
      outcome.rejectReason = "already_official";
      return json(
        { error: "This pdf is already the latest official upload" },
        409,
      );
    case "quotaExceeded":
      outcome.rejectReason = "quota_exceeded";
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
