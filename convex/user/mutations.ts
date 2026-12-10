import { v } from "convex/values";
import { Id } from "../_generated/dataModel";
import { internalMutation, mutation } from "../_generated/server";
import { CollectionPolicy } from "../types";
import { getUserIdFromFirebaseId } from "./helpers";
import { withoutUndefined } from "../util";
import { deleteAllSchedules } from "../schedules/helpers";

export const createUser = mutation({
  handler: async (ctx): Promise<Id<"users">> => {
    const { user, firebaseId } = await getUserIdFromFirebaseId(ctx);

    if (!user) {
      return ctx.db.insert("users", {
        firebaseId,
        collectionPolicy: "on",
        schedulesVersion: 0,
      });
    }
    return user._id;
  },
});

export const updateUser = mutation({
  args: { collectionPolicy: v.optional(CollectionPolicy) },
  handler: async (ctx, args) => {
    const { user } = await getUserIdFromFirebaseId(ctx);

    if (!user) return;

    return await ctx.db.patch("users", user._id, withoutUndefined(args));
  },
});

export const deleteUser = mutation({
  handler: async (ctx) => {
    const { user } = await getUserIdFromFirebaseId(ctx);

    if (!user) return;

    const userId = user._id;

    await deleteAllSchedules(ctx, userId);

    await ctx.db.delete(user._id);
  },
});

/**
 * Sets the role of a user. Internal only, run it from the CLI:
 * `bunx convex run user/mutations:setUserRole '{"firebaseId": "...", "role": "admin"}'`
 */
export const setUserRole = internalMutation({
  args: {
    firebaseId: v.string(),
    role: v.optional(v.union(v.literal("admin"))),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_firebaseId", (q) => q.eq("firebaseId", args.firebaseId))
      .unique();
    if (!user) {
      throw new Error("user not found");
    }
    await ctx.db.patch("users", user._id, { role: args.role });
  },
});
