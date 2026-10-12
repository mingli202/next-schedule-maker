import { internalQuery, query } from "../_generated/server";
import { getUserIdFromFirebaseId } from "./helpers";

/**
 * Gets the role of the current user
 */
export const getUserRole = query({
  handler: async (ctx) => {
    const { user } = await getUserIdFromFirebaseId(ctx);
    return user?.role;
  },
});

/**
 * Gets the current user, null if the user row does not exist
 */
export const getCurrentUser = internalQuery({
  handler: async (ctx) => (await getUserIdFromFirebaseId(ctx)).user,
});
