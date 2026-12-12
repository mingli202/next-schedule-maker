import { api } from "convex/_generated/api";
import { useConvexAuth, useQuery } from "convex/react";
import type { UserUploadData } from "convex/types";

/**
 * The uploads of the current user, newest first.
 * undefined while loading or when logged out
 * */
export function useUserUploads(): UserUploadData[] | undefined {
  const { isAuthenticated } = useConvexAuth();
  return useQuery(
    api.uploads.queries.getUserUploads,
    isAuthenticated ? {} : "skip",
  );
}
