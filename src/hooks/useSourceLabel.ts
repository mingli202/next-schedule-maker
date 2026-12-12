import {
  isSameSourceKey,
  OFFICIAL_SOURCE_KEY,
} from "src/lib/store/data-source";
import { useUserUploads } from "./useUserUploads";

const UPLOAD_SOURCE_PREFIX = "upload:";

/**
 * Human readable label for a saved schedule source tag
 * */
export function useSourceLabel(saved: string): string {
  const userUploads = useUserUploads();

  if (isSameSourceKey(saved, OFFICIAL_SOURCE_KEY)) {
    return "official data";
  }

  if (saved.startsWith(UPLOAD_SOURCE_PREFIX)) {
    // undefined = loading or logged out, so we can't tell if it was deleted
    if (userUploads === undefined) {
      return "an uploaded pdf";
    }
    const id = saved.slice(UPLOAD_SOURCE_PREFIX.length);
    return (
      userUploads.find((u) => u.userUploadId === id)?.displayName ??
      "a deleted upload"
    );
  }

  return saved;
}
