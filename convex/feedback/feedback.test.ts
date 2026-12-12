/// <reference types="vite/client" />
import { convexTest } from "convex-test";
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

const WEBHOOK_URL = "https://discord.test/api/webhooks/1/token";

type FetchFn = (...args: Parameters<typeof fetch>) => Promise<Response>;

let fetchMock: Mock<FetchFn>;

beforeEach(() => {
  vi.stubEnv("DISCORD_FEEDBACK_WEBHOOK_URL", WEBHOOK_URL);
  fetchMock = vi.fn<FetchFn>(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function sentBody() {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe(WEBHOOK_URL);
  return JSON.parse(init?.body as string);
}

describe("submitFeedback", () => {
  test("saves the feedback and posts it to Discord", async () => {
    const t = convexTest(schema, modules);

    await t.mutation(api.feedback.mutations.submitFeedback, {
      feedback: "  Great app  ",
      contactInfo: " me@example.com ",
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const saved = await t.run((ctx) => ctx.db.query("feedback").collect());
    expect(saved).toMatchObject([
      { feedback: "Great app", contactInfo: "me@example.com" },
    ]);

    const body = sentBody();
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.embeds[0].description).toBe("Great app");
    expect(body.embeds[0].fields[0].value).toBe("me@example.com");
  });

  test("says when no contact info was given", async () => {
    const t = convexTest(schema, modules);

    await t.mutation(api.feedback.mutations.submitFeedback, {
      feedback: "Hi",
      contactInfo: "   ",
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(sentBody().embeds[0].fields[0].value).toBe("Not provided");
  });

  test("truncates feedback longer than Discord allows", async () => {
    const t = convexTest(schema, modules);

    await t.mutation(api.feedback.mutations.submitFeedback, {
      feedback: "a".repeat(5000),
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const description: string = sentBody().embeds[0].description;
    expect(description).toHaveLength(4096);
    expect(description.endsWith("…")).toBe(true);
  });

  test("still saves the feedback when the webhook isn't configured", async () => {
    vi.stubEnv("DISCORD_FEEDBACK_WEBHOOK_URL", "");
    const t = convexTest(schema, modules);

    await t.mutation(api.feedback.mutations.submitFeedback, { feedback: "Hi" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).not.toHaveBeenCalled();
    const saved = await t.run((ctx) => ctx.db.query("feedback").collect());
    expect(saved).toHaveLength(1);
  });

  test("rejects empty feedback without notifying", async () => {
    const t = convexTest(schema, modules);

    await expect(
      t.mutation(api.feedback.mutations.submitFeedback, { feedback: "   " }),
    ).rejects.toThrow("Feedback is required.");
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
