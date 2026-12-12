import { v } from "convex/values";
import { internal } from "../_generated/api";
import { mutation } from "../_generated/server";

export const submitFeedback = mutation({
  args: {
    feedback: v.string(),
    contactInfo: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const feedback = args.feedback.trim();
    const contactInfo = args.contactInfo?.trim() || undefined;

    if (!feedback) {
      throw new Error("Feedback is required.");
    }

    const feedbackId = await ctx.db.insert("feedback", {
      feedback,
      contactInfo,
    });

    // runs after this mutation commits, a failed notification can't lose the feedback
    await ctx.scheduler.runAfter(0, internal.feedback.actions.notifyDiscord, {
      feedback,
      contactInfo,
    });

    return feedbackId;
  },
});
