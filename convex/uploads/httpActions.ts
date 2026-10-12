import { ActionCtx, env, httpAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { ParsedPdf } from "../types.generated";
import { OfficialUploadMetaData } from "../types";
import { corsHeaders } from "../cors";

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

  const formData = await req.formData();
  const file = formData.get("file");

  if (!(file instanceof File)) {
    return json({ error: "No file uploaded" }, 400);
  }

  if (file.type !== "application/pdf") {
    return json({ error: "File is not a pdf" }, 400);
  }

  const official = parseOfficialMetaData(formData.get("official"));
  if (official === "invalid") {
    return json({ error: "Invalid official metadata" }, 400);
  }
  if (official && user.role !== "admin") {
    return json({ error: "Only admins can publish official uploads" }, 403);
  }

  const hash = await hashFile(file);
  let uploadId = await ctx.runQuery(
    internal.uploads.queries.getUploadIdFromHash,
    { hash },
  );

  if (!uploadId) {
    const result = await parsePdf(file);
    if (!result.ok) {
      return json({ error: result.error }, result.status);
    }

    const storageId = await ctx.storage.store(
      toBlob(result.parsed.sectionsById),
    );
    const upload = await ctx.runMutation(internal.uploads.mutations.newUpload, {
      semester: result.parsed.semester,
      storageId,
      hash,
    });
    uploadId = upload.uploadId;

    // a concurrent upload of the same pdf won the race
    if (!upload.created) {
      await ctx.storage.delete(storageId);
    }
  }

  if (official) {
    const officialUploadId = await ctx.runMutation(
      internal.uploads.mutations.newOfficialUpload,
      { uploadId, displayName: file.name, comments: official.comments },
    );
    if (!officialUploadId) {
      return json(
        { error: "This pdf is already the latest official upload" },
        409,
      );
    }
    return json({ type: "official", officialUploadId }, 200);
  }

  const userUploadId = await ctx.runMutation(
    internal.uploads.mutations.newUserUpload,
    { uploadId, displayName: file.name },
  );
  return json({ type: "user", userUploadId }, 200);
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
    return { ok: true, parsed: (await res.json()) as ParsedPdf };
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
