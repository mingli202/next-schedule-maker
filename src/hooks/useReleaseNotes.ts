import { useCallback, useEffect, useState } from "react";
import { useCapture } from "src/hooks/useCapture";
import { LocalStorageKey } from "src/lib/storageKeys";

/**
 * Opens the release notes once per version
 * @param version the latest version, undefined when there is none
 * */
export function useReleaseNotes(version: string | undefined) {
  const key = LocalStorageKey.LAST_SEEN_VERSION;
  const [shouldOpen, setShouldOpen] = useState<boolean>(false);
  const capture = useCapture();

  useEffect(() => {
    if (version && localStorage.getItem(key) !== version) {
      capture("release_notes_opened", { auto_opened: true });
      setShouldOpen(true);
    }
  }, [version, capture]);

  const close = useCallback(() => {
    setShouldOpen(false);
    if (version) {
      localStorage.setItem(key, version);
    }
  }, [version]);

  const open = useCallback(() => {
    capture("release_notes_opened", { auto_opened: false });
    setShouldOpen(true);
  }, [capture]);

  return { shouldOpen, open, close } as const;
}
