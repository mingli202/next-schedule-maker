import { v } from "convex/values";
import { env, internalAction } from "../_generated/server";

/** Discord's limits for an embed's description and a field's value */
const MAX_DESCRIPTION_LENGTH = 4096;
const MAX_FIELD_LENGTH = 1024;

function truncate(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Posts a feedback to the Discord webhook in `DISCORD_FEEDBACK_WEBHOOK_URL`.
 * Does nothing when the variable isn't set, so deployments without it still
 * accept feedback.
 */
export const notifyDiscord = internalAction({
  args: {
    feedback: v.string(),
    contactInfo: v.optional(v.string()),
  },
  handler: async (_ctx, { feedback, contactInfo }) => {
    const webhookUrl = env.DISCORD_FEEDBACK_WEBHOOK_URL;
    if (!webhookUrl) {
      console.warn(
        "DISCORD_FEEDBACK_WEBHOOK_URL is not set, skipping feedback notification",
      );
      return;
    }

    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        // the text comes from users: never let it ping @everyone or anyone else
        allowed_mentions: { parse: [] },
        embeds: [
          {
            title: "New feedback",
            description: truncate(feedback, MAX_DESCRIPTION_LENGTH),
            fields: [
              {
                name: "Contact",
                value: truncate(
                  contactInfo ?? "Not provided",
                  MAX_FIELD_LENGTH,
                ),
              },
            ],
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(
        `Discord webhook failed with ${res.status}: ${await res.text()}`,
      );
    }
  },
});
