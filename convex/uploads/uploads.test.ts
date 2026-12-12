/// <reference types="vite/client" />
import { convexTest, type TestConvex } from "convex-test";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type Mock,
  test,
  vi,
} from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import type { ParsedPdf, Rating, Section } from "../types.generated";
import { MAX_PDF_SIZE, RATINGS_BATCH_SIZE } from "./httpActions";
import { MAX_UPLOADS_PER_USER, PARSER_VERSION } from "./mutations";

const SECTION: Section = {
  id: "1",
  course: "Science",
  section: "00001",
  domain: "CS",
  code: "420-110-AB",
  title: "Intro to Programming",
  leclabs: [
    {
      title: "Lecture",
      type: "lecture",
      prof: "Smith, Alice",
      rating: null,
      dayTimes: [{ day: "M", startTimeHhmm: "0900", endTimeHhmm: "1000" }],
    },
  ],
  more: "",
  viewData: [{ "1": [1, 3] }],
};

const PARSED: ParsedPdf = {
  semester: "Fall 2026",
  sectionsById: { [SECTION.id]: SECTION },
};

function withProf(id: string, prof: string): Section {
  return { ...SECTION, id, leclabs: [{ ...SECTION.leclabs[0], prof }] };
}

function parsedWith(...sections: Section[]): ParsedPdf {
  return {
    ...PARSED,
    sectionsById: Object.fromEntries(sections.map((s) => [s.id, s])),
  };
}

const PDF_A = "%PDF-1.4 schedule A";
const PDF_B = "%PDF-1.4 schedule B";

async function sha256(content: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(content),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

type FetchFn = (...args: Parameters<typeof fetch>) => Promise<Response>;
let backendMock: Mock<FetchFn>;

type T = TestConvex<typeof schema>;

function setup(): T {
  return convexTest(schema, modules);
}

async function seedUser(t: T, firebaseId: string, role?: "admin") {
  await t.run((ctx) =>
    ctx.db.insert("users", {
      firebaseId,
      collectionPolicy: "on",
      schedulesVersion: 0,
      role,
    }),
  );
  return t.withIdentity({ subject: firebaseId });
}

function upload(
  as: Pick<T, "fetch">,
  {
    content = PDF_A,
    official,
    updateRatings,
  }: { content?: string; official?: string; updateRatings?: boolean } = {},
) {
  const fd = new FormData();
  fd.set("file", new File([content], "a.pdf", { type: "application/pdf" }));
  if (official !== undefined) {
    fd.set("official", official);
  }
  if (updateRatings) {
    fd.set("updateRatings", "true");
  }
  return as.fetch("/sections/parse-pdf", { method: "POST", body: fd });
}

function rating(prof: string, overrides: Partial<Rating> = {}): Rating {
  return {
    prof,
    score: 88,
    avg: 4.6,
    nRating: 19,
    takeAgain: 90,
    difficulty: 2.3,
    status: "found",
    pId: "123",
    ...overrides,
  };
}

/** the sections stored by the only upload */
async function storedSections(t: T): Promise<Record<string, Section>> {
  return t.run(async (ctx) => {
    const [row] = await ctx.db.query("uploads").collect();
    const blob = await ctx.storage.get(row.storageId);
    return JSON.parse(await blob!.text());
  });
}

async function ratingsTable(t: T) {
  return t.run(async (ctx) =>
    (await ctx.db.query("ratings").collect())
      .map(({ _id, _creationTime, ...r }) => r)
      .sort((a, b) => a.prof.localeCompare(b.prof)),
  );
}

async function counts(t: T) {
  return t.run(async (ctx) => ({
    uploads: (await ctx.db.query("uploads").collect()).length,
    storage: (await ctx.db.system.query("_storage").collect()).length,
    officialUploads: (await ctx.db.query("officialUploads").collect()).length,
  }));
}

beforeEach(() => {
  vi.stubEnv("BACKEND_URL", "http://backend.test");
  vi.stubEnv("RATINGS_SCRAPE_SECRET", "secret");
  backendMock = vi.fn<FetchFn>(async () => Response.json(PARSED));
  vi.stubGlobal("fetch", backendMock);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("POST /sections/parse-pdf", () => {
  test("rejects unauthenticated requests without parsing", async () => {
    const t = setup();

    const res = await upload(t);

    expect(res.status).toBe(401);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(backendMock).not.toHaveBeenCalled();
    expect(await counts(t)).toMatchObject({ uploads: 0, storage: 0 });
  });

  test("stores a user upload with the parsed sections", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");

    const res = await upload(alice);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ type: "user" });

    const uploads = await alice.query(api.uploads.queries.getUserUploads);
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatchObject({
      displayName: "a.pdf",
      semester: "Fall 2026",
    });

    const stored = await t.run(async (ctx) => {
      const [row] = await ctx.db.query("uploads").collect();
      const blob = await ctx.storage.get(row.storageId);
      return JSON.parse(await blob!.text());
    });
    expect(stored).toStrictEqual(PARSED.sectionsById);
  });

  test("attaches ratings from the ratings table to the stored sections", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");
    // accents: prof names can't be keys of convex objects
    const accented = rating("Bérubé, Amélie");
    await t.run((ctx) => ctx.db.insert("ratings", accented));

    const rated = withProf("1", accented.prof);
    const unrated = withProf("2", "Doe, John");
    backendMock.mockImplementation(async () =>
      Response.json(parsedWith(rated, unrated)),
    );

    expect((await upload(alice)).status).toBe(200);

    const stored = await storedSections(t);
    expect(stored[rated.id].leclabs[0].rating).toStrictEqual(accented);
    expect(stored[unrated.id].leclabs[0].rating).toBeNull();
    expect(backendMock).toHaveBeenCalledTimes(1);
  });

  test("scrapes known and new profs into the ratings table when asked", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");
    await t.run(async (ctx) => {
      await ctx.db.insert("ratings", rating("Bérubé, Amélie", { pId: "1" }));
      await ctx.db.insert("ratings", rating("Old, Prof", { pId: "2" }));
      await ctx.db.insert(
        "ratings",
        rating("Gone, Glen", { pId: null, status: "foundn't" }),
      );
    });

    const fresh = [
      rating("Bérubé, Amélie", { pId: "1", score: 50 }),
      rating("Old, Prof", { pId: "2" }),
      rating("New, Nick", { pId: "3" }),
    ];
    let scrapeRequest: Request | undefined;
    backendMock.mockImplementation(async (input, init) => {
      const req = new Request(input, init);
      if (req.url.endsWith("/ratings/scrape")) {
        scrapeRequest = req;
        return Response.json(fresh);
      }
      return Response.json(
        parsedWith(withProf("1", "Bérubé, Amélie"), withProf("2", "New, Nick")),
      );
    });

    expect((await upload(alice, { updateRatings: true })).status).toBe(200);

    expect(scrapeRequest?.url).toBe("http://backend.test/ratings/scrape");
    expect(scrapeRequest?.headers.get("X-Scrape-Secret")).toBe("secret");
    // known profs are scraped with their pid, only unknown ones as new
    expect(await scrapeRequest?.json()).toStrictEqual({
      pids: { "Bérubé, Amélie": "1", "Old, Prof": "2", "Gone, Glen": null },
      profs: ["New, Nick"],
    });

    // scraped ratings replace or add to the table, the others are kept
    expect(await ratingsTable(t)).toStrictEqual(
      [...fresh, rating("Gone, Glen", { pId: null, status: "foundn't" })].sort(
        (a, b) => a.prof.localeCompare(b.prof),
      ),
    );

    const stored = await storedSections(t);
    expect(stored["1"].leclabs[0].rating).toStrictEqual(fresh[0]);
    expect(stored["2"].leclabs[0].rating).toStrictEqual(fresh[2]);
  });

  test("fails the upload without storing when scraping the ratings fails", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");
    const existing = rating("Smith, Alice");
    await t.run((ctx) => ctx.db.insert("ratings", existing));

    backendMock.mockImplementation(async (input) =>
      String(input).endsWith("/ratings/scrape")
        ? new Response("blocked", { status: 503 })
        : Response.json(PARSED),
    );

    const res = await upload(alice, { updateRatings: true });

    expect(res.status).toBe(502);
    expect(await res.json()).toStrictEqual({
      error: "Failed to update the ratings",
    });
    expect(await counts(t)).toMatchObject({ uploads: 0, storage: 0 });
    expect(await ratingsTable(t)).toStrictEqual([existing]);
    // parse, then the scrape and its retry
    expect(backendMock).toHaveBeenCalledTimes(3);
  });

  test("scrapes the ratings in batches, keeping the batches done before a failure", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");
    const profs = Array.from(
      { length: RATINGS_BATCH_SIZE * 2 + 1 },
      (_, i) => `Prof, ${String(i).padStart(3, "0")}`,
    );
    const batches: string[][] = [];
    const scrapeBatches = (failFrom: number) =>
      backendMock.mockImplementation(async (input, init) => {
        if (!String(input).endsWith("/ratings/scrape")) {
          return Response.json(
            parsedWith(...profs.map((p, i) => withProf(`${i}`, p))),
          );
        }
        const body: { profs: string[] } = JSON.parse(String(init?.body));
        batches.push(body.profs);
        if (batches.length > failFrom) {
          return new Response("timed out", { status: 504 });
        }
        return Response.json(body.profs.map((p) => rating(p)));
      });

    scrapeBatches(1);
    expect((await upload(alice, { updateRatings: true })).status).toBe(502);
    // the first batch is saved, the second failed twice
    expect(batches.map((b) => b.length)).toStrictEqual([
      RATINGS_BATCH_SIZE,
      RATINGS_BATCH_SIZE,
      RATINGS_BATCH_SIZE,
    ]);
    expect(await ratingsTable(t)).toHaveLength(RATINGS_BATCH_SIZE);
    expect(await counts(t)).toMatchObject({ uploads: 0, storage: 0 });

    batches.length = 0;
    scrapeBatches(Infinity);
    expect((await upload(alice, { updateRatings: true })).status).toBe(200);
    // the profs saved by the failed upload are now known, not new
    expect(batches.map((b) => b.length)).toStrictEqual([
      0,
      RATINGS_BATCH_SIZE,
      1,
    ]);
    expect(await ratingsTable(t)).toHaveLength(profs.length);
    const stored = await storedSections(t);
    expect(Object.values(stored).every((s) => s.leclabs[0].rating)).toBe(true);
  });

  test("dedupes the same pdf across users and repeat uploads", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");
    const bob = await seedUser(t, "bob", "admin");

    await upload(alice);
    expect((await upload(bob)).status).toBe(200);
    expect((await upload(alice)).status).toBe(200);

    expect(backendMock).toHaveBeenCalledTimes(1);
    expect(await counts(t)).toMatchObject({ uploads: 1, storage: 1 });
    expect(await alice.query(api.uploads.queries.getUserUploads)).toHaveLength(
      1,
    );
    expect(await bob.query(api.uploads.queries.getUserUploads)).toHaveLength(1);
  });

  test("forbids non admins from uploading without parsing", async () => {
    const t = setup();
    const carol = await seedUser(t, "carol");

    const personal = await upload(carol);
    const official = await upload(carol, {
      official: JSON.stringify({ comments: [] }),
    });

    expect(personal.status).toBe(403);
    expect(official.status).toBe(403);
    expect(backendMock).not.toHaveBeenCalled();
    expect(await counts(t)).toMatchObject({
      uploads: 0,
      storage: 0,
      officialUploads: 0,
    });
    expect(await carol.query(api.uploads.queries.getUserUploads)).toHaveLength(
      0,
    );
  });

  test("publishes an official upload once per latest pdf", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");
    const admin = await seedUser(t, "admin", "admin");
    await upload(alice);

    const official = JSON.stringify({ comments: ["hi"] });
    const first = await upload(admin, { official });

    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ type: "official" });
    const latest = await t.query(
      api.uploads.queries.getLatestOfficialUploadData,
    );
    expect(latest?.comments).toStrictEqual(["hi"]);

    const second = await upload(admin, { official });
    expect(second.status).toBe(409);
    expect(await counts(t)).toMatchObject({ officialUploads: 1 });
  });

  test("rejects malformed official metadata", async () => {
    const t = setup();
    const admin = await seedUser(t, "admin", "admin");

    const res = await upload(admin, { official: "nope" });

    expect(res.status).toBe(400);
    expect(backendMock).not.toHaveBeenCalled();
  });

  test("surfaces backend failures as readable errors without storing", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");

    backendMock.mockResolvedValueOnce(new Response("boom", { status: 500 }));
    const failed = await upload(alice);
    expect(failed.status).toBe(502);
    expect(failed.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await failed.json()).toStrictEqual({
      error: "Failed to parse the pdf",
    });

    backendMock.mockResolvedValueOnce(
      Response.json({ detail: "Could not parse PDF: boom" }, { status: 400 }),
    );
    const rejected = await upload(alice);
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toStrictEqual({
      error: "Could not parse PDF: boom",
    });

    expect(await counts(t)).toMatchObject({ uploads: 0, storage: 0 });
  });

  test("rejects malformed backend data without storing", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");

    backendMock.mockResolvedValueOnce(Response.json({ semester: "Fall" }));
    const res = await upload(alice);

    expect(res.status).toBe(502);
    expect(await counts(t)).toMatchObject({ uploads: 0, storage: 0 });
  });

  test("rejects pdfs over the size limit without parsing", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");

    const res = await upload(alice, {
      content: "x".repeat(MAX_PDF_SIZE + 1),
    });

    expect(res.status).toBe(413);
    expect(backendMock).not.toHaveBeenCalled();
  });

  test("rejects new uploads past the per user quota without parsing", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");
    await upload(alice);
    await t.run(async (ctx) => {
      const [aliceRow] = await ctx.db.query("users").collect();
      const [uploadRow] = await ctx.db.query("uploads").collect();
      for (let i = 1; i < MAX_UPLOADS_PER_USER; i++) {
        await ctx.db.insert("userUploads", {
          userId: aliceRow._id,
          uploadId: uploadRow._id,
          displayName: `${i}.pdf`,
        });
      }
    });
    backendMock.mockClear();

    const res = await upload(alice, { content: PDF_B });

    expect(res.status).toBe(429);
    expect(backendMock).not.toHaveBeenCalled();
    expect(await counts(t)).toMatchObject({ uploads: 1, storage: 1 });
  });

  test("re-parses pdfs parsed by an older parser version", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");
    const hash = await sha256(PDF_A);
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["{}"]));
      await ctx.db.insert("uploads", {
        hash,
        parserVersion: PARSER_VERSION - 1,
        semester: "Old",
        storageId,
      });
    });

    const res = await upload(alice);

    expect(res.status).toBe(200);
    expect(backendMock).toHaveBeenCalledTimes(1);
    const [latest] = await alice.query(api.uploads.queries.getUserUploads);
    expect(latest.semester).toBe(PARSED.semester);
  });

  test("deletes its own blob when a concurrent upload of the same pdf won", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");
    const hash = await sha256(PDF_A);
    let winnerStorageId: string | undefined;

    // the other request finishes while this one is being parsed
    backendMock.mockImplementationOnce(async () => {
      await t.run(async (ctx) => {
        const storageId = await ctx.storage.store(
          new Blob([JSON.stringify(PARSED.sectionsById)]),
        );
        winnerStorageId = storageId;
        await ctx.db.insert("uploads", {
          hash,
          parserVersion: PARSER_VERSION,
          semester: PARSED.semester,
          storageId,
        });
      });
      return Response.json(PARSED);
    });

    const res = await upload(alice);

    expect(res.status).toBe(200);
    expect(await counts(t)).toMatchObject({ uploads: 1, storage: 1 });
    const storageIds = await t.run(async (ctx) =>
      (await ctx.db.system.query("_storage").collect()).map((s) => s._id),
    );
    expect(storageIds).toStrictEqual([winnerStorageId]);
    expect(await alice.query(api.uploads.queries.getUserUploads)).toHaveLength(
      1,
    );
  });
});

describe("deleteUserUpload", () => {
  test("ignores deleting another user's upload", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");
    const bob = await seedUser(t, "bob", "admin");
    await upload(alice);
    const [aliceUpload] = await alice.query(api.uploads.queries.getUserUploads);

    await bob.mutation(api.uploads.mutations.deleteUserUpload, {
      userUploadId: aliceUpload.userUploadId,
    });

    expect(await alice.query(api.uploads.queries.getUserUploads)).toHaveLength(
      1,
    );
  });

  test("keeps shared uploads and deletes them once unreferenced", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");
    const bob = await seedUser(t, "bob", "admin");
    await upload(alice);
    await upload(bob);
    const [aliceUpload] = await alice.query(api.uploads.queries.getUserUploads);
    const [bobUpload] = await bob.query(api.uploads.queries.getUserUploads);

    await alice.mutation(api.uploads.mutations.deleteUserUpload, {
      userUploadId: aliceUpload.userUploadId,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const survivor = await t.run((ctx) => ctx.db.query("uploads").first());
    expect(survivor).not.toBeNull();
    expect(survivor?.deleteScheduleId).toBeUndefined();

    await bob.mutation(api.uploads.mutations.deleteUserUpload, {
      userUploadId: bobUpload.userUploadId,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await counts(t)).toMatchObject({ uploads: 0, storage: 0 });
  });

  test("re-uploading before the deletion runs cancels it", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");
    await upload(alice);
    const [aliceUpload] = await alice.query(api.uploads.queries.getUserUploads);

    await alice.mutation(api.uploads.mutations.deleteUserUpload, {
      userUploadId: aliceUpload.userUploadId,
    });
    expect((await upload(alice)).status).toBe(200);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await counts(t)).toMatchObject({ uploads: 1, storage: 1 });
    expect(backendMock).toHaveBeenCalledTimes(1);
  });

  test("keeps an upload that only an official upload references", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");
    const admin = await seedUser(t, "admin", "admin");
    await upload(alice);
    await upload(admin, { official: JSON.stringify({ comments: [] }) });
    const [aliceUpload] = await alice.query(api.uploads.queries.getUserUploads);

    await alice.mutation(api.uploads.mutations.deleteUserUpload, {
      userUploadId: aliceUpload.userUploadId,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await counts(t)).toMatchObject({
      uploads: 1,
      storage: 1,
      officialUploads: 1,
    });
    expect(
      await t.query(api.uploads.queries.getLatestOfficialUploadData),
    ).not.toBeNull();
  });

  test("publishing an upload pending deletion cancels the deletion", async () => {
    const t = setup();
    const alice = await seedUser(t, "alice", "admin");
    const admin = await seedUser(t, "admin", "admin");
    await upload(alice);
    const [aliceUpload] = await alice.query(api.uploads.queries.getUserUploads);

    await alice.mutation(api.uploads.mutations.deleteUserUpload, {
      userUploadId: aliceUpload.userUploadId,
    });
    const official = await upload(admin, {
      official: JSON.stringify({ comments: [] }),
    });
    expect(official.status).toBe(200);
    expect(
      (await t.run((ctx) => ctx.db.query("uploads").first()))?.deleteScheduleId,
    ).toBeUndefined();

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(backendMock).toHaveBeenCalledTimes(1);
    expect(await counts(t)).toMatchObject({
      uploads: 1,
      storage: 1,
      officialUploads: 1,
    });
  });
});
